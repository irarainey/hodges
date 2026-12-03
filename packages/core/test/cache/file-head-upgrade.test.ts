import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished } from "vitest";
import { SqliteStore } from "../../src/cache/sqlite-store";

it("recovers a legacy file's commit only for the matching generation and identical historical report", () => {
  const dir = mkdtempSync(join(tmpdir(), "hodges-file-head-"));
  const path = join(dir, "cache.sqlite");
  let db = new SqliteStore(path);
  onTestFinished(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const scope = db.scope("one");
  const head = "b".repeat(40),
    url = "https://github.com/example/repo";
  const profile = JSON.stringify(["model", "medium"]);
  const current = JSON.stringify(["review-files", 1, profile, "current"]);
  const previous = JSON.stringify(["review-files", 1, profile, "older"]);
  const history = JSON.stringify(["review-history", 1, profile]);
  const file = {
    path: "one.ts",
    fingerprint: "one",
    report: { summary: "saved" },
  };
  scope.set(url, "review-head", "1", {
    revision: { id: JSON.stringify([head, "base"]) },
    fileGeneration: "current",
  });
  scope.set(url, current, file.path, file);
  scope.set(url, previous, file.path, file);
  scope.set(url, history, file.fingerprint, file);
  scope.set(url, history, "old", { ...file, fingerprint: "old" });
  db.close();
  const legacy = new DatabaseSync(path);
  legacy.exec("PRAGMA user_version=2");
  legacy.close();
  db = new SqliteStore(path);
  const reopened = db.scope("one");
  for (const [kind, key] of [
    [current, file.path],
    [history, file.fingerprint],
  ])
    expect(reopened.get(url, kind, key)).toMatchObject({
      report: { reviewedHead: head },
    });
  expect(reopened.get(url, previous, file.path)).toEqual(file);
  expect(reopened.get(url, history, "old")).toEqual({
    ...file,
    fingerprint: "old",
  });
});
