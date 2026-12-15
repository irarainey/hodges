import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished, vi } from "vitest";
import { profileKey } from "../../src/cache/profile";
import { ReviewCache } from "../../src/cache/review-cache";
import { SqliteStore } from "../../src/cache/sqlite-store";
import { measureReview } from "../../src/observability/review-metrics";
import { PreparedPulls, type PullDetails } from "../../src/pulls/details";
import { queueStamp } from "../../src/pulls/list/item";
import { descriptionKey } from "../../src/pulls/revision";
import { openReviewedPull } from "../../src/review/open-pull";
import { fixtureScores } from "../fixtures/risk-scores";

const url = "https://github.com/example/repo";
const report = {
  level: "low",
  scores: fixtureScores(1),
  summary: "First review.\n\nThe guide uses the new name.",
} as const;
const file = {
  path: "guide.md",
  fingerprint: "guide-patch",
  report: {
    level: report.level,
    summary: report.summary,
    scores: report.scores,
    findings: [],
  },
};
const details: PullDetails = {
  revision: "old",
  title: "Guide",
  description: "",
  commits: { items: [], truncated: false },
  files: { items: [{ path: file.path, status: "modified" }], truncated: false },
};

it("restores both current and previous overviews without their legacy walkthrough", () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("workspace");
  const saved = {
    ...report,
    sources: {
      revision: details.revision ?? "old",
      sections: [{ paths: [file.path] }],
    },
  };
  const legacy = { ...saved, walkthrough: { steps: [{ path: "old.ts" }] } };
  new ReviewCache(scope).beginPull(url, 1, details).savePull(legacy);
  const cache = new ReviewCache(scope);
  expect(cache.restore(url, 1, details).cached?.pull).toEqual(saved);
  expect(
    cache.restoreDisplayed(url, 1, { ...details, revision: "next" }).cached
      ?.pull,
  ).toEqual({ ...saved, previous: true });
});

it.each(["memory", "sqlite"])(
  "keeps the count across fresh attempts, not across changed comparisons or cleared data (%s)",
  (storage) => {
    const db = new SqliteStore(":memory:");
    onTestFinished(() => db.close());
    const cache = new ReviewCache(
      storage === "sqlite" ? db.scope("workspace") : undefined,
    );
    const head = "a".repeat(40);
    const pr = {
      ...details,
      headCommit: head,
      revision: JSON.stringify([head, "b".repeat(40)]),
    };
    const complete = {
      ...report,
      changeCount: 2,
      coverage: {
        listed: 1,
        reviewed: 1,
        partialDiffs: 1,
        listTruncated: false,
      },
    };
    const start = () => cache.beginPull(url, 1, pr, undefined, undefined, true);
    start().savePull(complete);
    const retry = start();
    expect(retry.expectedChangeCount).toBe(2);
    retry.savePull({
      ...complete,
      changeCount: 1,
      coverage: { ...complete.coverage, reviewed: 0 },
    });
    expect(start().expectedChangeCount).toBe(2);
    expect(() => start().savePull({ ...complete, changeCount: 3 })).toThrow(
      /different change count/,
    );
    for (const other of [
      { ...pr, revision: JSON.stringify([head, "c".repeat(40)]) },
      { ...pr, files: { ...pr.files, items: [] } },
      { ...pr, files: { ...pr.files, truncated: true } },
    ])
      expect(
        cache.beginPull(url, 1, other).expectedChangeCount,
      ).toBeUndefined();
    expect(cache.beginPull(url, 2, pr).expectedChangeCount).toBeUndefined();
    cache.forget(url);
    expect(start().expectedChangeCount).toBeUndefined();
  },
);

it.each(["unchanged", "new head", "new wording"])(
  "protects the active review when a delayed detail read finishes: %s",
  async (change) => {
    const db = new SqliteStore(":memory:");
    onTestFinished(() => db.close());
    const scope = db.scope("signed-in"),
      cache = new ReviewCache(scope);
    const prepared = new PreparedPulls(scope);
    const old = { ...details, headCommit: "a".repeat(40), queueStamp: "old" };
    const latest =
      change === "unchanged"
        ? old
        : change === "new head"
          ? {
              ...old,
              revision: "new",
              headCommit: "b".repeat(40),
              queueStamp: "new",
            }
          : { ...old, description: "New wording", queueStamp: "edited" };
    if (change !== "unchanged") cache.beginPull(url, 1, old);
    vi.spyOn(prepared, "open").mockResolvedValueOnce({
      details: old,
      feedback: {},
    });
    const opening = openReviewedPull(prepared, cache, {
      grant: { url, auth: "github" },
      credentials: { mode: "github", token: "test" },
      number: 1,
      signal: new AbortController().signal,
    });
    const writer = cache.beginPull(url, 1, latest);
    writer.savePull(report);
    if (change === "unchanged")
      expect((await opening).cached?.pull).toEqual(report);
    else await expect(opening).rejects.toThrow("PR changed");
    writer.assertCurrent();
    expect(new ReviewCache(scope).rating(url, 1, latest.queueStamp)).toEqual(
      report,
    );
  },
);

// This in-memory check took 5.26s on Windows CI with the default 5s limit.
it("reconstructs older overview pills only from a matching complete set of local reviews", {
  timeout: process.platform === "win32" ? 15_000 : undefined,
}, () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("signed-in");
  const cache = new ReviewCache(scope);
  const current = {
    ...details,
    queueStamp: "current",
    headCommit: "a".repeat(40),
  };
  const writer = cache.beginPull(url, 1, current);
  const coverage = {
    listed: 1,
    reviewed: 1,
    partialDiffs: 0,
    listTruncated: false,
  };
  const pills = () =>
    cache.openingReview(url, 1, current).coverage()?.breakdown;
  scope.set(url, "pr-details-v4", "1", { details: current });
  writer.savePull({ ...report, coverage });
  expect(pills()).toBeUndefined();
  writer.saveFile(file);
  writer.savePull({ ...report, coverage });
  expect(pills()).toMatchObject({ risk: { low: 1 }, byKind: {} });
  expect(
    cache.openingReview(url, 1, { ...current, queueStamp: "other" }).coverage()
      ?.breakdown,
  ).toBeUndefined();
  scope.set(url, "pr-details-v4", "1", {
    details: {
      ...current,
      files: {
        items: [{ path: "other.ts", status: "added" }],
        truncated: false,
      },
    },
  });
  expect(pills()).toBeUndefined();
});

it("promotes previous revisions' reports only after matching the current patch, path and profile", () => {
  const cache = new ReviewCache();
  cache.fileWriter(url, 1, details.revision)(file);
  const next = { ...details, revision: "next" };
  expect(cache.restore(url, 1, next).cached).toBeUndefined();
  const snapshot = cache.beginPull(url, 1, next);
  expect(snapshot.files.size).toBe(0);
  expect(snapshot.reuseFile(file.path, "different patch")).toBeUndefined();
  expect(snapshot.reuseFile("renamed.md", file.fingerprint)).toBeUndefined();
  for (const scoped of [
    cache.beginPull(`${url}-other`, 1, next),
    cache.beginPull(url, 2, next),
    cache.beginPull(url, 1, next, "another-model"),
    cache.beginPull(url, 1, next, undefined, "short"),
    cache.beginPull(url, 1, next, undefined, undefined, false, {
      general: "Focus on compatibility.",
    }),
    new ReviewCache().beginPull(url, 1, next),
  ]) {
    expect(scoped.reuseFile(file.path, file.fingerprint)).toBeUndefined();
  }
  expect(cache.restore(url, 1, next).cached).toBeUndefined();
  expect(snapshot.reuseFile(file.path, file.fingerprint)).toBe(file);
  expect(cache.restore(url, 1, next).cached?.files).toEqual([file]);
  expect(cache.restore(url, 1, details).cached).toBeUndefined();
});

it("drops the former aggregate immediately if the provider disproves a current fingerprint", () => {
  const cache = new ReviewCache();
  const run = cache.beginPull(url, 1, details);
  run.saveFile(file);
  run.savePull(report);
  const slow = cache.fileWriter(url, 1, details.revision);
  const retry = cache.beginPull(url, 1, details);
  expect(retry.reuseFile(file.path, "new patch")).toBeUndefined();
  slow(file);
  expect(cache.restore(url, 1, details).cached).toBeUndefined();
});

it("promotes exactly compatible legacy file history but not a different prompt profile", async () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("workspace");
  const legacy = JSON.stringify(["review-history", 1, profileKey("lead")]);
  scope.set(url, legacy, file.fingerprint, file);
  const lookup = (model: string, revision: string) =>
    new ReviewCache(scope)
      .beginPull(url, 1, { ...details, revision }, model)
      .reuseFile(file.path, file.fingerprint);
  const metrics = vi.fn();
  await measureReview(
    async () => expect(lookup("other", "first")).toBeUndefined(),
    metrics,
  );
  expect(metrics.mock.lastCall?.[0]).toMatchObject({
    fileCacheOtherProfile: 1,
  });
  expect(lookup("lead", "second")).toEqual(file);
  scope.delete(url, legacy, file.fingerprint);
  expect(lookup("lead", "third")).toEqual(file);
});

it("does not promote a dismissed finding when the file is unchanged but its caller may have changed", () => {
  const cache = new ReviewCache();
  cache.fileWriter(
    url,
    1,
    details.revision,
  )({
    ...file,
    report: { ...file.report, findingCheck: "related" },
  });
  expect(
    cache
      .beginPull(url, 1, { ...details, revision: "new-caller" })
      .reuseFile(file.path, file.fingerprint),
  ).toBeUndefined();
});

it("keeps reviews made with other guidance as history, not current PR or commit evidence", () => {
  const cache = new ReviewCache();
  const pr = { ...details, headCommit: "abc", queueStamp: "stamp" };
  const general = "Focus on upgrades.";
  const repository = "Explain service restarts.";
  const guidance = { general, repository };
  const previous = cache.beginPull(
    url,
    1,
    pr,
    undefined,
    "short",
    false,
    guidance,
  );
  previous.saveFile(file);
  previous.savePull(report);
  cache.saveCommit(url, 1, pr.headCommit, report, {
    revision: pr.revision,
    stamp: pr.queueStamp,
    length: "short",
    guidance,
  });
  const restored = (preferences: typeof guidance) =>
    cache.restoreDisplayed(url, 1, pr, undefined, "short", preferences).cached;
  const changedGuidance = { general, repository: "Different service." };
  expect(restored(changedGuidance)).toMatchObject({
    pull: { previous: true },
    files: [{ report: { previous: true } }],
    commitHistory: [{ id: pr.headCommit }],
  });
  expect(restored(changedGuidance)?.commits).toEqual([
    { id: pr.headCommit, report: { ...report, previous: true } },
  ]);
  for (const mismatch of [
    changedGuidance,
    { general: "Other style.", repository },
    { general: repository, repository: general },
    { general },
    { repository },
  ])
    expect(
      cache.restore(url, 1, pr, undefined, "short", mismatch).cached,
    ).toBeUndefined();
  expect(
    cache.reviewedTip(
      url,
      1,
      pr.queueStamp,
      undefined,
      "short",
      changedGuidance,
    ),
  ).toBeUndefined();
  expect(restored({ repository, general })).toMatchObject({
    pull: report,
    files: [file],
    commits: [{ id: pr.headCommit }],
  });
});

it("checks the saved overview's own source head on first open, even when the cache slot appears current", () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("first-open");
  const reviewedHead = "a".repeat(40),
    headCommit = "b".repeat(40);
  const saved = new ReviewCache(scope).beginPull(url, 1, {
    ...details,
    headCommit: reviewedHead,
  });
  saved.saveFile(file);
  saved.savePull(report);
  const reopened = new ReviewCache(scope);
  const current = { ...details, headCommit };
  expect(reopened.restoreDisplayed(url, 1, current).cached).toMatchObject({
    outdatedHead: reviewedHead,
    pull: { ...report, previous: true },
    files: [{ report: { reviewedHead, previous: true } }],
  });
  expect(reopened.beginPull(url, 1, current).currentPull).toBeUndefined();
});

it("rejects stale synthesis across metadata changes, even if metadata reverts", () => {
  const cache = new ReviewCache();
  const old = cache.beginPull(url, 1, details);
  const changed = { ...details, title: "Different intent" };
  cache.restore(url, 1, changed, "other profile");
  cache.restore(url, 1, details);
  expect(() => old.savePull(report)).toThrow();
  expect(cache.restore(url, 1, details).cached).toBeUndefined();
});

it("keeps a confirmed review and its writer when an older list response arrives", () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("signed-in");
  const cache = new ReviewCache(scope);
  const pr = (tip: string, title = details.title) => ({
    ...details,
    headCommit: tip,
    revision: JSON.stringify([tip, "base"]),
    queueStamp: JSON.stringify([tip, "base", "main", title, ""]),
  });
  const current = pr("b".repeat(40)),
    older = pr("a".repeat(40));
  const writer = cache.beginPull(url, 1, current);
  writer.saveFile(file);
  writer.savePull(report);
  const delayed = cache.displayRating(url, 1, older.queueStamp);
  expect(delayed).toMatchObject({ previous: true });
  expect(new ReviewCache(scope).openingReview(url, 1, current).current).toBe(
    true,
  );
  cache.rating(url, 1, pr(current.headCommit, "Earlier wording").queueStamp);
  expect(writer.wordingChanged()).toBe(true);
  writer.savePull({ ...report, summary: "Current overview." });
  expect(new ReviewCache(scope).restore(url, 1, current).cached).toMatchObject({
    pull: { summary: "Current overview." },
    files: [{ path: file.path }],
  });
  cache.restore(url, 1, older);
  expect(() => writer.savePull(report)).toThrow("changed during synthesis");
});

it("renews the comparison with each saved result, not the other files, profiles or PRs", () => {
  const db = new SqliteStore(":memory:");
  const clock = vi.spyOn(Date, "now");
  onTestFinished(() => {
    clock.mockRestore();
    db.close();
  });
  const scope = db.scope("desktop"),
    warm = new ReviewCache(scope);
  const pr = { ...details, headCommit: "a".repeat(40), queueStamp: "stamp" };
  const day = 86_400_000;
  clock.mockReturnValue(day);
  const original = warm.beginPull(url, 1, pr);
  original.saveFile(file);
  original.savePull(report);
  warm.beginPull(url, 1, pr, "other-model").savePull(report);
  warm.beginPull(url, 2, pr).savePull(report);
  warm.beginPull(url, 3, pr).saveFile(file);
  clock.mockReturnValue(90 * day);
  const recent = { ...report, summary: "Rechecked overview." };
  warm.beginPull(url, 1, pr).savePull(recent);
  warm.fileWriter(url, 3, pr.revision)(file);
  clock.mockReturnValue(92 * day);
  db.pruneExpired();
  for (const cache of [warm, new ReviewCache(scope)]) {
    expect(cache.restoreDisplayed(url, 1, pr).cached).toEqual({
      pull: recent,
      files: [],
    });
    expect(cache.rating(url, 1, pr.queueStamp, "other-model")).toBeUndefined();
    expect(
      cache.beginPull(url, 1, pr, "other-model").currentPull,
    ).toBeUndefined();
    const snapshot = cache.beginPull(url, 1, pr);
    expect(snapshot.currentFile(file.path)).toBeUndefined();
    expect(snapshot.reuseFile(file.path, file.fingerprint)).toBeUndefined();
    expect(
      cache
        .reviewedTip(url, 1, pr.queueStamp)
        ?.matchingFile(file.path, file.fingerprint),
    ).toBeUndefined();
    expect(cache.displayRating(url, 2, pr.queueStamp)).toBeUndefined();
    expect(cache.restoreDisplayed(url, 2, pr).cached).toBeUndefined();
    expect(cache.restore(url, 3, pr).cached?.files).toEqual([file]);
  }
});

it("ignores file commit links but still retires an overview when its rename source changes", () => {
  const cache = new ReviewCache();
  const renamed = (previousPath: string, lastCommit?: string) => ({
    ...details,
    files: {
      items: [{ path: "guide.md", status: "rename", previousPath, lastCommit }],
      truncated: false,
    },
  });
  const writer = cache.beginPull(url, 1, renamed("before.md"));
  writer.savePull(report);
  expect(
    cache.restore(url, 1, renamed("before.md", "a".repeat(40))).cached?.pull,
  ).toEqual(report);
  expect(
    cache.restoreDisplayed(url, 1, renamed("other.md", "a".repeat(40))).cached
      ?.pull?.previous,
  ).toBe(true);
});

it.each(["memory", "SQLite"])(
  "retires corrected file reviews across profiles but keeps unchanged files current in %s",
  (storage) => {
    const db = storage === "SQLite" ? new SqliteStore(":memory:") : undefined;
    onTestFinished(() => db?.close());
    const scope = db?.scope("test");
    let cache = new ReviewCache(scope);
    const current = {
      ...details,
      queueStamp: "current",
      headCommit: "a".repeat(40),
      files: {
        truncated: false,
        items: [
          { path: file.path, status: "renamed", previousPath: "old.md" },
          { path: "removed.ts", status: "added" },
          { path: "kept.ts", status: "modified" },
        ],
      },
    };
    for (const profile of [undefined, "other"]) {
      const writer = cache.beginPull(url, 1, current, profile);
      for (const { path } of current.files.items)
        writer.saveFile({
          ...file,
          path,
          fingerprint: path,
          report: {
            ...file.report,
            level: path === "kept.ts" ? "low" : "dangerous",
          },
        });
      writer.savePull(report);
    }
    if (scope) cache = new ReviewCache(scope);
    const slow = cache.fileWriter(url, 1, current.revision);
    const beforeRead = cache.guardRead(url, 1);
    const corrected = {
      ...current,
      files: {
        truncated: false,
        items: [
          { ...current.files.items[0], previousPath: "different.md" },
          current.files.items[2],
        ],
      },
    };
    cache.restoreDisplayed(url, 1, corrected);
    slow(file);
    expect(() => beforeRead({ revision: current.revision })).toThrow(
      "PR changed",
    );
    if (scope) cache = new ReviewCache(scope);
    for (const profile of [undefined, "other"]) {
      const shown = cache.restoreDisplayed(url, 1, corrected, profile).cached;
      expect(shown?.pull?.previous).toBe(true);
      expect(shown?.files.map((f) => f.path).sort()).toEqual([
        file.path,
        "kept.ts",
      ]);
      expect(
        shown?.files.find((f) => f.path === file.path)?.report.previous,
      ).toBe(true);
      expect(
        cache
          .restore(url, 1, corrected, profile)
          .cached?.files.map((f) => f.path),
      ).toEqual(["kept.ts"]);
      expect(cache.openingReview(url, 1, corrected, profile).file).toBe("low");
    }
  },
);

it("keeps active review writers through PR and profile eviction but not a revision change", async () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("signed-in");
  const cache = new ReviewCache(scope);
  await cache.runReview(
    url,
    1,
    "pull",
    false,
    new AbortController().signal,
    async () => {
      const writer = cache.beginPull(url, 1, details);
      for (let number = 2; number <= 26; number++)
        cache.restoreDisplayed(url, number, details);
      for (let i = 0; i < 5; i++)
        cache.restoreDisplayed(url, 1, details, `profile-${i}`);
      writer.savePull(report);
      expect(
        new ReviewCache(scope).restore(url, 1, details).cached?.pull,
      ).toEqual(report);
      cache.restore(url, 1, { ...details, revision: "next" });
      expect(() => writer.savePull(report)).toThrow("changed during synthesis");
    },
  );
});

it.each(["lagging", "absent"])(
  "keeps an Azure review and chat current with %s merge metadata",
  (mode) => {
    const db = new SqliteStore(":memory:");
    onTestFinished(() => db.close());
    const scope = db.scope("signed-in");
    const repo = "https://dev.azure.com/org/proj/_git/demo";
    const head = "a".repeat(40),
      base = "b".repeat(40),
      old = "c".repeat(40);
    const stamp = (mergeHead: string, target = "main", mergeBase = base) =>
      JSON.stringify([mergeHead, mergeBase, target, details.title, ""]);
    const revision = JSON.stringify([head, base]);
    const pr = { title: details.title, targetRefName: "main" };
    expect(queueStamp(pr, false)).toBeUndefined();
    const initial = {
      ...details,
      headCommit: head,
      revision,
      queueStamp:
        mode === "lagging" ? stamp(old) : queueStamp(pr, false, revision),
    };
    const review = { ...report, chatId: "current-conversation" };
    const cache = new ReviewCache(scope);
    const writer = cache.beginPull(repo, 1, initial);
    writer.savePull(review);
    cache.saveCommit(repo, 1, head, review, {
      revision: initial.revision,
      stamp: initial.queueStamp,
    });
    const caughtUp = { ...initial, queueStamp: stamp(head) };
    expect(cache.rating(repo, 1, caughtUp.queueStamp)).toEqual(review);
    const reopened = new ReviewCache(scope);
    expect(reopened.openingReview(repo, 1, caughtUp).current).toBe(true);
    expect(reopened.restoreDisplayed(repo, 1, caughtUp).cached).toMatchObject({
      pull: review,
      commits: [{ id: head, report: review }],
    });
    expect(
      reopened.restore(repo, 1, caughtUp).cached?.pull?.previous,
    ).toBeUndefined();
    // An unconfirmed new merge tip must not detach the overview's generation.
    const pending = stamp("d".repeat(40));
    expect(reopened.rating(repo, 1, pending)).toBeUndefined();
    const targetAdvanced = {
      ...caughtUp,
      queueStamp: stamp(head, "main", "e".repeat(40)),
    };
    expect(reopened.rating(repo, 1, targetAdvanced.queueStamp)).toBeUndefined();
    expect(reopened.restore(repo, 1, targetAdvanced).cached?.pull).toEqual(
      review,
    );
    expect(
      new ReviewCache(scope).rating(repo, 1, targetAdvanced.queueStamp),
    ).toEqual(review);
    expect(
      reopened.restore(repo, 1, {
        ...caughtUp,
        queueStamp: stamp(head, "release"),
      }).cached?.pull,
    ).toBeUndefined();
    const next = {
      ...initial,
      headCommit: old,
      revision: JSON.stringify([old, base]),
    };
    expect(cache.restoreDisplayed(repo, 1, next).cached?.outdatedHead).toBe(
      head,
    );
  },
);

it("restores the overview and files after wording edits without returning the old verdict on the list or on reopen", () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("one");
  const pr = (description: string, target = "main") => ({
    ...details,
    description,
    queueStamp: JSON.stringify([
      "head",
      "base",
      target,
      details.title,
      description,
    ]),
  });
  const original = pr("Old wording"),
    edited = pr("New wording");
  const key = descriptionKey(original);
  expect.assert(key);
  const cache = new ReviewCache(scope);
  const run = cache.beginPull(url, 1, original);
  run.saveFile(file);
  run.savePull({ ...report, descriptionCheck: { key, verdict: "Clear" } });
  expect(cache.rating(url, 1, edited.queueStamp)).toEqual(report);
  const reopened = new ReviewCache(scope);
  expect(reopened.restore(url, 1, edited).cached).toEqual({
    pull: report,
    files: [file],
  });
  expect(reopened.rating(url, 1, edited.queueStamp)).toEqual(report);
  const retargeted = pr("New wording", "release");
  expect(reopened.rating(url, 1, retargeted.queueStamp)).toBeUndefined();
  expect(reopened.restore(url, 1, retargeted).cached?.pull).toBeUndefined();
});

it("does not let an overlapping PR or older file writer overwrite an explicit file refresh", () => {
  const cache = new ReviewCache();
  const old = cache.beginPull(url, 1, details);
  old.saveFile(file);
  const slow = cache.fileWriter(url, 1, details.revision);
  const otherPath = cache.fileWriter(url, 1, details.revision);
  const fresh = { ...file, report: { ...file.report, summary: "New review" } };
  cache.fileWriter(url, 1, details.revision)(fresh);
  slow(file);
  otherPath({ ...file, path: "other.md", fingerprint: "other" });
  expect(() => old.saveFile(file)).toThrow();
  expect(() => old.savePull(report)).toThrow();
  expect(cache.restore(url, 1, details).cached?.files).toEqual([
    fresh,
    expect.objectContaining({ path: "other.md" }),
  ]);
  expect(cache.restore(url, 1, details).cached?.pull).toBeUndefined();
});

it("preserves a matching overview across file reruns, concurrent synthesis and a cache restart", () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("refresh");
  const pr = {
    ...details,
    headCommit: "a".repeat(40),
    description: "Guide",
    queueStamp: "same",
  };
  const original = {
    ...file,
    report: { ...file.report, reviewedHead: pr.headCommit, model: "lead" },
  };
  const key = descriptionKey(pr);
  expect.assert(key);
  const overview = {
    ...report,
    reviewedAt: 10,
    descriptionCheck: { key, verdict: "Clear" as const },
  };
  const initial = new ReviewCache(scope).beginPull(url, 1, pr);
  initial.saveFile(original);
  initial.savePull(overview);
  const cache = new ReviewCache(scope);
  const inFlight = cache.beginPull(url, 1, pr);
  const refreshed = {
    ...original,
    report: {
      ...original.report,
      summary: "Another explanation.",
      level: "dangerous" as const,
      scores: fixtureScores(4),
      reviewedAt: 20,
      chatId: "new",
    },
  };
  expect(cache.fileWriter(url, 1, pr.revision)(refreshed)).toBe(true);
  expect(inFlight.currentFile(file.path)).toEqual(refreshed);
  expect(
    new ReviewCache(scope).displayRating(url, 1, pr.queueStamp),
  ).toMatchObject({
    fileReviewLevel: "dangerous",
    level: overview.level,
  });
  expect(inFlight.saveFile(original)).toEqual(refreshed);
  const reopen = () => new ReviewCache(scope).restore(url, 1, pr).cached;
  expect(reopen()).toEqual({ pull: overview, files: [refreshed] });
  inFlight.savePull({ ...overview, reviewedAt: 30 });
  expect(reopen()).toEqual({
    pull: { ...overview, reviewedAt: 30 },
    files: [refreshed],
  });
});

it.each(["patch", "model", "panel", "contents", "head"] as const)(
  "rejects in-flight synthesis and archives the overview when a file rerun changes its %s",
  (changed) => {
    const cache = new ReviewCache();
    const pr = { ...details, headCommit: "a".repeat(40) };
    const original = {
      ...file,
      report: {
        ...file.report,
        reviewedHead: pr.headCommit,
        model: "lead",
        usedModels: ["lead", "peer"],
      },
    };
    const run = cache.beginPull(url, 1, pr);
    run.saveFile(original);
    run.savePull(report);
    expect(
      cache.fileWriter(
        url,
        1,
        pr.revision,
      )({
        ...original,
        ...(changed === "patch" && { fingerprint: "different" }),
        report: {
          ...original.report,
          ...(changed === "model" && { model: "new-default" }),
          ...(changed === "panel" && { usedModels: ["lead"] }),
          ...(changed === "contents" && { context: "whole-file" }),
          ...(changed === "head" && { reviewedHead: "b".repeat(40) }),
        },
      }),
    ).toBe(false);
    expect(() => run.savePull(report)).toThrow("changed during synthesis");
    expect(cache.restore(url, 1, pr).cached?.pull).toBeUndefined();
    expect(cache.restoreDisplayed(url, 1, pr).cached?.pull).toMatchObject({
      previous: true,
    });
  },
);

it("detaches writers even after a revision reverts or a repo grant is replaced", () => {
  const cache = new ReviewCache();
  const other = `${url}-other`;
  cache.beginPull(other, 1, details).saveFile(file);
  const writer = cache.fileWriter(url, 1, details.revision);
  const old = cache.beginPull(url, 1, details);
  cache.restore(url, 1, { ...details, revision: "next" });
  const current = cache.beginPull(url, 1, details);
  writer(file);
  expect(() => old.saveFile(file)).toThrow();
  expect(current.reuseFile(file.path, file.fingerprint)).toBeUndefined();
  current.saveFile(file);
  const revoked = cache.fileWriter(url, 1, details.revision);
  cache.forget(url);
  revoked(file);
  expect(() => current.savePull(report)).toThrow();
  expect(
    cache.beginPull(url, 1, details).reuseFile(file.path, file.fingerprint),
  ).toBeUndefined();
  expect(cache.restore(other, 1, details).cached?.files).toEqual([file]);
});

it("bounds restored files and historical fingerprints independently of input size", () => {
  const cache = new ReviewCache();
  const snapshot = cache.beginPull(url, 1, details);
  for (let index = 0; index < 300; index++) {
    const key = String(index);
    snapshot.saveFile({ path: key, fingerprint: key, report: file.report });
  }
  expect(cache.restore(url, 1, details).cached?.files.length).toBeLessThan(300);
  const next = cache.beginPull(url, 1, { ...details, revision: "next" });
  expect(next.reuseFile("0", "0")).toBeUndefined();
  expect(next.reuseFile("299", "299")?.report).toBe(file.report);
});

it("reopens completed assessments beyond the memory window without trusting changed PRs or crossing scopes", () => {
  const dir = mkdtempSync(join(tmpdir(), "hodges-review-cache-"));
  const path = join(dir, "cache.sqlite");
  let db = new SqliteStore(path);
  onTestFinished(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const restart = () => {
    db.close();
    db = new SqliteStore(path);
    return new ReviewCache(db.scope("one"));
  };
  const sha = "1".repeat(40);
  const listed = {
    ...details,
    headCommit: sha,
    queueStamp: "stamp",
    commits: { items: [{ id: sha, message: "Change" }], truncated: false },
    files: {
      items: Array.from({ length: 160 }, (_, i) => ({
        path: `${i}.ts`,
        status: "modified",
      })),
      truncated: false,
    },
  };
  const scope = db.scope("one");
  let cache = new ReviewCache(scope);
  const writer = cache.beginPull(url, 1, listed);
  scope.transaction(() => {
    for (const { path } of listed.files.items)
      writer.saveFile({ ...file, path, fingerprint: `hash:${path}` });
  });
  writer.savePull(report);
  cache.saveCommit(url, 1, sha, report, {
    revision: listed.revision,
    stamp: listed.queueStamp,
  });
  cache = restart();
  const restored = cache.restore(url, 1, listed).cached;
  expect(restored?.files).toHaveLength(160);
  expect(restored?.pull).toEqual(report);
  expect(restored?.commits).toEqual([{ id: sha, report }]);
  expect(cache.rating(url, 1, "stamp")).toEqual(report);
  expect(
    cache.restore(url, 1, listed, "different-model").cached,
  ).toBeUndefined();
  expect(
    new ReviewCache(db.scope("two")).restore(url, 1, listed).cached,
  ).toBeUndefined();
  expect(cache.rating(url, 1, "new-stamp")).toBeUndefined();
  expect(cache.displayRating(url, 1, "new-stamp")).toEqual({
    ...report,
    reviewedHead: sha,
    previous: true,
  });
  cache = restart();
  const changed = {
    ...listed,
    revision: "new",
    headCommit: "2".repeat(40),
    queueStamp: "new-stamp",
    commits: { items: [], truncated: false },
  };
  expect(cache.restore(url, 1, changed).cached).toBeUndefined();
  const visible = cache.restoreDisplayed(url, 1, changed, "other-model").cached;
  expect(visible?.pull).toEqual({ ...report, previous: true });
  expect(visible?.outdatedHead).toBe(sha);
  expect(visible?.files).toHaveLength(160);
  expect(visible?.commits).toBeUndefined();
  expect(cache.restoreDisplayed(url, 10, changed).cached).toBeUndefined();
  const next = cache.beginPull(url, 1, changed);
  expect(next.reuseFile("0.ts", "other-hash")).toBeUndefined();
  expect(next.reuseFile("0.ts", "hash:0.ts")?.report).toEqual({
    ...file.report,
    reviewedHead: changed.headCommit,
  });
  next.savePull(report);
  const retry = cache.beginPull(url, 1, changed);
  expect(retry.reuseFile("0.ts", "replaced")).toBeUndefined();
  cache = restart();
  expect(cache.restore(url, 1, changed).cached).toBeUndefined();
  expect(cache.restoreDisplayed(url, 1, changed).cached?.pull).toEqual({
    ...report,
    previous: true,
  });

  cache.forget(url);
  cache = restart();
  expect(cache.restore(url, 1, listed).cached).toBeUndefined();
  expect(cache.restoreDisplayed(url, 1, listed).cached).toBeUndefined();
  expect(
    cache.beginPull(url, 1, listed).reuseFile("0.ts", "hash:0.ts"),
  ).toBeUndefined();
}, 15_000);

it("recovers provable heads from pre-upgrade reviews without mistaking Azure's merge metadata for its reviewed iteration", () => {
  const dir = mkdtempSync(join(tmpdir(), "hodges-head-upgrade-"));
  const path = join(dir, "cache.sqlite");
  let db = new SqliteStore(path);
  onTestFinished(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const old = "a".repeat(40),
    current = "b".repeat(40);
  const azure = "https://dev.azure.com/acme/project/_git/demo";
  const store = db.scope("one");
  store.set(azure, "review-head", "1", {
    revision: { id: JSON.stringify([old, current]) },
    pullGeneration: "generation",
    fileGeneration: "files",
  });
  for (const [repo, number, generation] of [
    [azure, 1, "generation"],
    [azure, 2, "archived"],
    [url, 1, "archived"],
  ] as const) {
    store.set(
      repo,
      "review-pull",
      JSON.stringify([number, "profile", generation]),
      {
        stamp: JSON.stringify([
          repo === url ? old : current,
          null,
          "main",
          "Title",
          "",
        ]),
        report,
      },
    );
  }
  db.close();
  const legacy = new DatabaseSync(path);
  legacy.exec("PRAGMA user_version=1");
  legacy.close();
  db = new SqliteStore(path);
  const cache = new ReviewCache(db.scope("one"));
  const open = (repo: string, number: number, headCommit?: string) =>
    cache.restoreDisplayed(repo, number, {
      ...details,
      headCommit,
      revision: headCommit,
    }).cached;
  expect(open(url, 1, current)?.outdatedHead).toBe(old);
  expect(open(azure, 1, current)?.outdatedHead).toBe(old);
  expect(open(azure, 2, current)?.outdatedHead).toBeUndefined();
  expect(open(url, 1, old)?.outdatedHead).toBeUndefined();
  expect(open(url, 1)?.outdatedHead).toBeUndefined();
});

it("retains repeated commit reviews across fresh runs and restarts only as audit entries", async () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const store = db.scope("one");
  const sha = "a".repeat(40);
  const current = {
    ...details,
    headCommit: sha,
    commits: { items: [{ id: sha, message: "Old change" }], truncated: false },
  };
  const cache = new ReviewCache(store);
  const old = cache.beginPull(url, 1, current);
  old.saveFile(file);
  old.savePull(report);
  const high = {
    ...report,
    level: "dangerous",
    scores: fixtureScores(4),
  } as const;
  store.set(url, JSON.stringify(["review-commit", 1, "legacy-profile"]), sha, {
    id: sha,
    report,
  });
  cache.saveCommit(url, 1, sha, high, {
    revision: current.revision,
    stamp: current.queueStamp,
    model: "first-model",
  });
  cache.saveCommit(url, 1, sha, report, {
    revision: current.revision,
    stamp: current.queueStamp,
  });
  expect(
    cache.restore(url, 1, current, "first-model").cached?.commits,
  ).toBeUndefined();
  expect(cache.restore(url, 1, current).cached?.commits?.[0].report).toEqual(
    report,
  );
  await cache.runReview(
    url,
    1,
    "pull",
    true,
    new AbortController().signal,
    async () => {
      cache.beginPull(url, 1, current, undefined, undefined, true);
      expect(() => old.savePull(report)).toThrow();
    },
  );
  const reopened = new ReviewCache(store);
  expect(reopened.displayRating(url, 1)).toBeUndefined();
  expect(reopened.restore(url, 1, current).cached).toBeUndefined();
  const saved = reopened.restoreDisplayed(url, 1, {
    ...current,
    headCommit: "b".repeat(40),
    revision: "new",
  }).cached;
  expect(saved?.commits).toBeUndefined();
  expect(saved?.files).toEqual([]);
  expect(saved?.pull).toBeUndefined();
  expect(saved?.commitHistory?.map((e) => e.report.level)).toEqual([
    "low",
    "dangerous",
    "low",
  ]);
  expect(
    reopened.beginPull(url, 1, current).reuseFile(file.path, file.fingerprint),
  ).toBeUndefined();
});

it("shows partial work before synthesis and retains display-only results without a provider revision", () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const store = db.scope("desktop");
  const cache = new ReviewCache(store);
  const unstamped = { ...details, revision: undefined };
  const run = cache.beginPull(url, 1, unstamped);
  run.saveFile(file);
  const reopened = new ReviewCache(store);
  expect(reopened.displayRating(url, 1)).toBe("partial");
  expect(reopened.restoreDisplayed(url, 1, unstamped).cached?.files).toEqual([
    { ...file, report: { ...file.report, previous: true } },
  ]);
  run.savePull(report);
  expect(reopened.displayRating(url, 1)).toEqual({ ...report, previous: true });
  expect(
    reopened.beginPull(url, 1, details).reuseFile(file.path, file.fingerprint),
  ).toBeUndefined();
});
