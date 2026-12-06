import { expect, it, onTestFinished, vi } from "vitest";
import { ReviewCache } from "../../src/cache/review-cache";
import { SqliteStore } from "../../src/cache/sqlite-store";
import { readFileChange } from "../../src/diff/file-change";
import { PreparedPulls } from "../../src/pulls/details";
import { summariseSelection } from "../../src/review/selection";
import { fixtureScores } from "../fixtures/risk-scores";

it.each(["file", "overview"])(
  "a delayed %s review cannot displace a newer review writer",
  async (kind) => {
    const db = new SqliteStore(":memory:");
    const scope = db.scope("test"),
      cache = new ReviewCache(scope),
      prepared = new PreparedPulls(scope);
    onTestFinished(() => {
      prepared.clear();
      db.close();
      vi.restoreAllMocks();
    });
    const grant = {
      url: "https://github.com/example/race",
      auth: "github",
    } as const;
    const credentials = { mode: "github", token: "fixture" } as const;
    const signal = new AbortController().signal;
    const old = "a".repeat(40),
      base = "b".repeat(40),
      newer = "c".repeat(40);
    let head = old;
    const metadata = () =>
      Response.json({
        number: 1,
        title: "PR",
        head: { sha: head },
        base: { sha: base },
      });
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith("/1")) return metadata();
        if (path.endsWith("/files"))
          return Response.json([
            { filename: "one.ts", status: "added", patch: "+one" },
          ]);
        return Response.json([]);
      });
    const { details, snapshot } = await prepared.open(
      grant,
      credentials,
      1,
      signal,
    );
    const preview = await readFileChange(
      grant,
      credentials,
      1,
      "one.ts",
      signal,
      scope,
    );
    if (preview.kind !== "patch") throw Error("Expected fixture patch");
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    fetcher.mockImplementationOnce(async () => {
      const response = metadata();
      entered();
      await waiting;
      return response;
    });
    const report = {
      level: "ok",
      scores: fixtureScores(0),
      summary: "Current.",
    } as const;
    const file = vi.fn(async () => ({ ...report, findings: [] }));
    const run = summariseSelection(
      { summariseFile: file, summarisePull: async () => report },
      {
        grant,
        credentials,
        number: 1,
        signal,
        cache,
        selection:
          kind === "file"
            ? { path: "one.ts", fingerprint: preview.fingerprint }
            : undefined,
        execution: { prepared, snapshot },
      },
    );
    await started;
    head = newer;
    const writer = cache.beginPull(grant.url, 1, {
      ...details,
      headCommit: newer,
      revision: JSON.stringify([newer, base]),
      queueStamp: "newer",
    });
    writer.savePull(report);
    release();
    await expect(run).rejects.toThrow("PR changed");
    writer.assertCurrent();
    expect(new ReviewCache(scope).rating(grant.url, 1, "newer")).toEqual(
      report,
    );
    expect(file).not.toHaveBeenCalled();
  },
);
