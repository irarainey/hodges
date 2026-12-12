import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activityLog, pullDiagnosticKey } from "@workspace/core/activity-log";
import {
  currentPullKey,
  noteHostFailure,
} from "@workspace/core/host-diagnostics";
import { RepositoryError } from "@workspace/core/repositories";
import { SqliteStore } from "@workspace/core/sqlite-store";
import { expect, it, onTestFinished, vi } from "vitest";
import { channels } from "../../src/ipc/channels";
import { loggedInvoke } from "../../src/observability/activity";
import { desktopDiagnostics } from "../../src/observability/diagnostics";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "hodges-diag-"));
  const db = new SqliteStore(":memory:");
  const directory = join(root, "Hodges", "log");
  const log = activityLog("desktop", undefined, currentPullKey);
  const open = () =>
    desktopDiagnostics(db.scope("diagnostics"), directory, log);
  const diagnostics = open();
  onTestFinished(() => {
    diagnostics.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });
  return { root, directory, log, diagnostics, open };
}

it.each([
  ["AbortError", "cancelled"],
  ["TimeoutError", "timedOut"],
  ["TypeError", "failed"],
])(
  "preserves %s when a repository handler returns a public error reply",
  async (name, outcome) => {
    const sink = vi.fn();
    const reply = { error: "private-repository-message" };
    const result = await loggedInvoke(
      activityLog("desktop", sink),
      channels.getFileChange,
      true,
      {},
      async () => {
        noteHostFailure(
          new RepositoryError(reply.error, undefined, {
            cause: Object.assign(new Error("private-cause"), { name }),
          }),
        );
        return reply;
      },
    );
    expect(result).toBe(reply);
    expect(sink.mock.lastCall?.[0]).toMatchObject({
      outcome,
      context: { exception: "RepositoryError" },
    });
    expect(JSON.stringify(sink.mock.calls)).not.toContain("private-");
  },
);

it("writes both desktop sources in order in one opt-in session file and stops immediately", async () => {
  const { root, directory, log, diagnostics, open } = fixture();
  const out = vi.spyOn(console, "info").mockImplementation(() => {});
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  const chosen = join(root, "private-folder");
  const input = { enabled: true, directory: chosen };
  expect(() => diagnostics.update(input)).toThrow();
  await diagnostics.choose(async () => chosen);
  expect(await diagnostics.choose(async () => null)).toBeNull();
  const preEnable = log("application");
  expect(readdirSync(root)).toEqual([]);
  expect(diagnostics.settings()).toEqual({ enabled: false, directory });
  diagnostics.update(input);
  preEnable("completed");
  const run = vi.fn(async () => ({ error: "private-repo-and-path" }));
  await expect(
    loggedInvoke(log, channels.signIn, false, "private-key", run),
  ).rejects.toThrow("Access denied");
  expect(run).not.toHaveBeenCalled();
  await loggedInvoke(
    log,
    channels.summarisePull,
    true,
    { file: "private-path" },
    run,
  );
  await loggedInvoke(
    log,
    channels.windowControl,
    true,
    "close",
    async () => {},
  );
  await expect(
    loggedInvoke(
      log,
      channels.windowControl,
      true,
      "private-control",
      async () => {
        throw new Error("private-reason");
      },
    ),
  ).rejects.toThrow("private-reason");
  const record = {
    source: "web",
    action: "copyText",
    operation: 10,
    outcome: "completed",
    private: "private-question",
  };
  diagnostics.renderer(record);
  diagnostics.renderer({ ...record, action: "private-renderer\ninjection" });
  diagnostics.renderer({ ...record, metrics: { "private-injected": 1 } });
  diagnostics.renderer({ ...record, rendererExit: "private-exception" });
  diagnostics.renderer({
    ...record,
    context: { provider: "private-repository" },
  });
  log("rendererExit")("failed", undefined, undefined, { rendererExit: "oom" });
  log("reviewExecution")("failed", undefined, undefined, {
    metrics: { sdkSends: 4, modelDispatches: NaN, "private-counter": 7 },
  });

  const session = join(chosen, readdirSync(chosen)[0]);
  expect(readdirSync(session)).toEqual(["hodges.log"]);
  const main = readFileSync(join(session, "hodges.log"), "utf8");
  expect(main.split("\n")[0]).toMatch(
    /^# Hodges \d+\.\d+\.\d+ \| desktop \| \S+ \S+ \| (?:Electron|Bun|Node) [\d.]+ \| Copilot SDK \d+\.\d+\.\d+/,
  );
  expect(main.match(/^# Hodges /gm)).toHaveLength(1);
  expect(main).toContain("request window close: completed");
  expect(main).toContain("change window: failed");
  expect(main).toMatch(/WARN +\[desktop #\d+\] sign in: denied/);
  expect(main).toMatch(/ERROR \[desktop #\d+\] review file: failed/);
  expect(main).toMatch(/desktop interface exited: failed.*\(oom\)/);
  expect(main).toMatch(/review execution: failed.*sdkSends=4/);
  expect(main).not.toContain("modelDispatches");
  expect(main).not.toMatch(/application|private-|\[web #/);
  expect(
    main.match(/\[desktop interface #10\] copy text: completed/g),
  ).toHaveLength(1);
  expect(main.indexOf("copy text: completed")).toBeLessThan(
    main.indexOf("desktop interface exited"),
  );
  diagnostics.close();
  const resumed = open();
  try {
    expect(resumed.settings()).toEqual(input);
    const pending = log("reviewChat");
    resumed.update({ ...input, enabled: false });
    const files = readdirSync(chosen).map((name) =>
      join(chosen, name, "hodges.log"),
    );
    const contents = files.map((file) => readFileSync(file, "utf8"));
    pending("failed", 500, new Error("private-exception"));
    log("application")("failed");
    resumed.renderer(record);
    expect(files.map((file) => readFileSync(file, "utf8"))).toEqual(contents);
    expect(files).toHaveLength(2);
    expect(existsSync(directory)).toBe(false);
    expect(out).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
  } finally {
    resumed.close();
  }
});

it("rejects an unwritable destination without enabling logging or silently falling back", async () => {
  const { root, directory, diagnostics } = fixture();
  const file = join(root, "not-a-directory");
  writeFileSync(file, "private-fixture");
  await diagnostics.choose(async () => file);
  expect(() =>
    diagnostics.update({ enabled: true, directory: file }),
  ).toThrow();
  expect(diagnostics.settings()).toEqual({ enabled: false, directory });
  expect(existsSync(directory)).toBe(false);
});

it("groups interface retries and concurrent background work by PR only within one log file", async () => {
  const { directory, log, diagnostics } = fixture();
  const input = { enabled: true, directory };
  const pr = {
    url: "https://github.com/private-org/private-repo",
    number: 870449,
  };
  const key = pullDiagnosticKey("getPullDetails", pr.url, pr.number);
  const event = {
    source: "web",
    action: "getPullDetails",
    operation: 85,
    outcome: "started",
    pullKey: key,
  };
  diagnostics.update(input);
  diagnostics.renderer(event);
  const read = (url: string, number: number) =>
    loggedInvoke(
      log,
      channels.getPullDetails,
      true,
      { url, number },
      async () => {
        await Promise.resolve();
        log("readReviewSnapshot")("completed");
        return { error: "private-failure" };
      },
    );
  await Promise.all([
    read(`${pr.url}.git`, pr.number),
    read(pr.url, pr.number + 1),
    read(`${pr.url}-other`, pr.number),
    read(pr.url, pr.number),
  ]);
  const readLog = (folder: string) =>
    readFileSync(join(directory, folder, "hodges.log"), "utf8");
  const [first] = readdirSync(directory);
  const lines = readLog(first);
  const labels = [...lines.matchAll(/ pr=([0-9a-f]{24})\b/g)].map(
    (match) => match[1],
  );
  // Four host records per request (read plus nested snapshot), one interface record.
  expect(labels).toHaveLength(17);
  expect(new Set(labels).size).toBe(3);
  expect(labels.filter((label) => label === labels[0])).toHaveLength(9);
  expect(lines).not.toContain(key);
  expect(lines).not.toMatch(/private-|870449/);
  diagnostics.update({ ...input, enabled: false });
  diagnostics.update(input);
  diagnostics.renderer(event);
  const second = readdirSync(directory).find((name) => name !== first);
  expect.assert(second);
  expect(readLog(second)).toMatch(/desktop interface #85.* pr=[0-9a-f]{24}/);
  expect(readLog(second)).not.toContain(labels[0]);
});

it("stops at the destination byte budget without changing old logs or unrelated files", () => {
  const { directory, diagnostics, log } = fixture();
  const input = { enabled: true, directory };
  mkdirSync(directory, { recursive: true });
  const unrelated = join(directory, "main.log");
  writeFileSync(unrelated, "private-note");
  diagnostics.update(input);
  diagnostics.update({ ...input, enabled: false });
  const previous = readdirSync(directory).find((name) => name !== "main.log");
  expect.assert(previous);
  const old = join(directory, previous, "main.log");
  writeFileSync(old, "legacy file");
  const budget = 32 * 1024 * 1024;
  truncateSync(old, budget - 2048);
  diagnostics.update(input);
  for (let i = 0; i < 50; i++) log("application")("completed");
  expect(diagnostics.settings().unavailable).toBe(true);
  const sessions = readdirSync(directory).filter((name) => name !== "main.log");
  const size = sessions.reduce(
    (sum, name) => sum + statSync(join(directory, name, "hodges.log")).size,
    statSync(old).size,
  );
  expect(size).toBeLessThanOrEqual(budget);
  expect(statSync(old).size).toBe(budget - 2048);
  expect(readFileSync(unrelated, "utf8")).toBe("private-note");
});

it("does not keep creating empty log sessions in a full destination", () => {
  const { directory, diagnostics } = fixture();
  mkdirSync(directory, { recursive: true });
  for (let i = 0; i < 128; i++) {
    mkdirSync(
      join(directory, `2026-01-02T03-04-05-000Z-${String(i).padStart(6, "0")}`),
    );
  }
  expect(() => diagnostics.update({ enabled: true, directory })).toThrow(
    /limit/,
  );
  expect(readdirSync(directory)).toHaveLength(128);
  expect(diagnostics.settings().enabled).toBe(false);
});
