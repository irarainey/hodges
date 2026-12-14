import { expect, it, onTestFinished, vi } from "vitest";
import {
  type ActivityRecord,
  activityLog,
} from "../../../src/observability/activity-log";
import { PreparedPulls } from "../../../src/pulls/snapshots/prepared-pulls";
import { summariseSelection } from "../../../src/review/selection";
import { fixtureScores } from "../../fixtures/risk-scores";

it.each(["hit", "stale"])(
  "accounts for live provider reads and credits only a used snapshot (%s)",
  async (ticket) => {
    const prepared = new PreparedPulls();
    onTestFinished(() => {
      prepared.clear();
      vi.restoreAllMocks();
    });
    const grant = {
      auth: "github",
      url: "https://github.com/private-owner/private-repository",
    } as const;
    const credentials = { mode: "github", token: "private-token" } as const;
    const signal = new AbortController().signal;
    const pr = {
      number: 1,
      title: "private-title",
      head: { sha: "a".repeat(40) },
      base: { sha: "b".repeat(40) },
    };
    const reads: string[] = [];
    let now = 0;
    let wroteOverview = false;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
      now += 7;
      const { pathname } = new URL(String(address));
      reads.push(pathname);
      if (pathname.endsWith("/1")) {
        if (wroteOverview && ticket === "stale")
          throw Error("private-provider-exception");
        return Response.json(pr);
      }
      if (pathname.endsWith("/files"))
        return Response.json([
          {
            filename: "private-file.ts",
            sha: "c".repeat(40),
            status: "modified",
            patch: "@@ -1 +1 @@\n-old\n+private-patch",
          },
        ]);
      if (pathname.includes("/git/blobs/"))
        return new Response(null, { status: 403 });
      if (pathname.endsWith("/user")) return Response.json({ id: 2 });
      return Response.json([]);
    });
    const { snapshot } = await prepared.open(grant, credentials, 1, signal);
    expect(snapshot).toBeTruthy();
    const preparedReads = reads.length;
    reads.length = 0;
    if (ticket === "stale") pr.head.sha = "d".repeat(40);
    const logged: ActivityRecord[] = [];
    const report = {
      level: "ok",
      scores: fixtureScores(0),
      summary: "Done.",
    } as const;
    const review = summariseSelection(
      {
        async summariseFile() {
          now += 10_000;
          return { ...report, findings: [] };
        },
        async summarisePull() {
          wroteOverview = true;
          return report;
        },
      },
      {
        grant,
        credentials,
        number: 1,
        signal,
        execution: {
          prepared,
          snapshot,
          activity: activityLog("desktop", (entry) => logged.push(entry)),
        },
      },
    );
    if (ticket === "hit")
      await expect(review).resolves.toMatchObject({
        coverage: { reviewed: 1 },
      });
    else await expect(review).rejects.toThrow("Could not reach");
    const end = logged.find(
      (entry) =>
        entry.action === "reviewExecution" && entry.outcome !== "started",
    );
    const metrics = end?.metrics;
    const liveSnapshot = reads.findIndex((path) =>
      path.includes("/git/blobs/"),
    );
    expect(liveSnapshot).toBe(ticket === "hit" ? 1 : 4);
    const freshnessReads = reads.length - liveSnapshot - 1;
    expect(freshnessReads).toBeGreaterThan(0);
    const credit = ticket === "hit" ? preparedReads : 0;
    expect(metrics).toMatchObject({
      sourceReads: reads.length + credit,
      snapshotReads: liveSnapshot + credit,
      fileEvidenceReads: 1,
      fileEvidenceReadMs: 7,
      freshnessReads,
      freshnessReadMs: freshnessReads * 7,
    });
    if (ticket === "hit") {
      expect(metrics?.preparedSnapshotReads).toBe(preparedReads);
      expect(metrics?.preparedSnapshotReadMs).toBeGreaterThan(0);
      expect(metrics?.snapshotReadMs).toBe(
        (metrics?.preparedSnapshotReadMs ?? 0) + 7,
      );
    } else {
      expect(metrics?.preparedSnapshotReads).toBeUndefined();
      expect(metrics?.preparedSnapshotReadMs).toBeUndefined();
    }
    expect(JSON.stringify(logged)).not.toMatch(/private-|https:\/\//);
  },
);
