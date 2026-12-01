import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activityLog } from "@workspace/core/activity-log";
import { SqliteStore } from "@workspace/core/sqlite-store";
import { expect, it, onTestFinished, vi } from "vitest";
import { channels } from "../../src/ipc/channels";
import { loggedInvoke } from "../../src/observability/activity";
import { desktopDiagnostics } from "../../src/observability/diagnostics";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "hodges-diag-"));
  const db = new SqliteStore(":memory:");
  const directory = join(root, "Hodges", "log");
  const log = activityLog("desktop");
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

it("writes nothing until Save; persists the chosen folder, separates sources and stops immediately", async () => {
  const { root, directory, log, diagnostics, open } = fixture();
  const out = vi.spyOn(console, "info").mockImplementation(() => {});
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  const chosen = join(root, "private-folder");
  const input = { enabled: true, directory: chosen };
  expect(() => diagnostics.update(input)).toThrow();
  await diagnostics.choose(async () => chosen);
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
  log("rendererExit")("failed", undefined, undefined, { rendererExit: "oom" });
  log("reviewExecution")("failed", undefined, undefined, {
    metrics: { sdkSends: 4, modelDispatches: NaN, "private-counter": 7 },
  });
  const session = join(chosen, readdirSync(chosen)[0]);
  const read = (file: string) => readFileSync(join(session, file), "utf8");
  const main = read("main.log");
  expect(main).toMatch(/WARN +\[desktop #\d+\] sign in: denied/);
  expect(main).toMatch(/ERROR \[desktop #\d+\] review file: failed/);
  expect(main).toMatch(/renderer process exit: failed.*\(oom\)/);
  expect(main).toMatch(/review execution: failed.*sdkSends=4/);
  expect(main).not.toContain("modelDispatches");
  expect(main).not.toMatch(/application|private-|copy text/);
  expect(read("renderer.log").trim().split("\n")).toHaveLength(1);
  expect(read("renderer.log")).toContain("copy text: completed");
  expect(read("renderer.log")).not.toContain("private-");
  diagnostics.close();
  const resumed = open();
  try {
    expect(resumed.settings()).toEqual(input);
    const pending = log("reviewChat");
    resumed.update({ ...input, enabled: false });
    const files = readdirSync(chosen).map((name) =>
      join(chosen, name, "main.log"),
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
