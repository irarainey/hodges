import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished } from "vitest";
import { SqliteStore } from "../../src/cache/sqlite-store";

it("trims legacy scopes on startup and enforces the same budget across scope handles", {
  timeout: process.env.CI && process.platform === "win32" ? 15_000 : undefined,
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "hodges-budget-"));
  const path = join(dir, "cache.sqlite");
  const seed = new DatabaseSync(path);
  seed.exec(`BEGIN;
    CREATE TABLE cache(scope TEXT NOT NULL,repo TEXT NOT NULL,kind TEXT NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,bytes INTEGER NOT NULL,written INTEGER NOT NULL,expires INTEGER NOT NULL, PRIMARY KEY(scope,repo,kind,key));
    PRAGMA user_version=3`);
  // Exercise the upgrade using recorded sizes without writing hundreds of MiB.
  const insert = seed.prepare(
    "INSERT INTO cache(scope,repo,kind,key,value,bytes,written,expires) VALUES(?,'repo','kind',?,'null',?,?,?)",
  );
  const budget = 128 * 1024 * 1024,
    expiry = Date.now() + 60_000;
  for (const scope of ["over", "near", "isolated"])
    insert.run(scope, "old", scope === "over" ? 64 : 8, 1, expiry);
  insert.run("over", "new", budget - 16, 2, expiry);
  insert.run("near", "new", budget - 16, 2, expiry);
  for (const [key, bytes] of [
    ["first", 8],
    ["second", 5],
    ["third", 3],
  ] as const)
    insert.run("tied", key, bytes, 1, expiry);
  insert.run("tied", "large", budget - 16, 2, expiry);
  seed.exec("COMMIT");
  seed.close();
  const db = new SqliteStore(path);
  onTestFinished(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const has = (scope: string, key: string) =>
    db.scope(scope).has("repo", "kind", key);
  expect(has("over", "old")).toBe(false);
  expect(has("over", "new")).toBe(true);
  expect(has("near", "old")).toBe(true);
  db.scope("near").set("repo", "kind", "first", "1234");
  db.scope("near").set("repo", "kind", "second", "1234");
  expect(has("near", "old")).toBe(false);
  expect(has("near", "new")).toBe(true);
  expect(has("isolated", "old")).toBe(true);
  db.scope("tied").set("repo", "kind", "latest", "ten bytes");
  expect(has("tied", "first")).toBe(false);
  expect(has("tied", "second")).toBe(false);
  expect(has("tied", "third")).toBe(true);
  expect(has("tied", "large")).toBe(true);
});

it("keeps byte totals consistent through replacement, rollback, expiry and clearing", () => {
  const dir = mkdtempSync(join(tmpdir(), "hodges-accounting-"));
  const path = join(dir, "cache.sqlite");
  const db = new SqliteStore(path);
  const second = new SqliteStore(path);
  const reader = new DatabaseSync(path);
  onTestFinished(() => {
    reader.close();
    second.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const checkTotals = () =>
    expect(
      reader
        .prepare("SELECT scope,bytes FROM cache_scope_totals ORDER BY scope")
        .all(),
    ).toEqual(
      reader
        .prepare(
          "SELECT scope,SUM(bytes) AS bytes FROM cache GROUP BY scope ORDER BY scope",
        )
        .all(),
    );
  const scope = db.scope("one");
  scope.transaction(() => {
    scope.set("repo", "kind", "current", "text");
    scope.set("repo", "kind", "previous", "longer text");
    scope.set("other", "kind", "expired", "expired", 0);
    db.scope("two").set("repo", "kind", "key", "separate");
  });
  second.scope("one").set("repo", "kind", "current", "changed");
  checkTotals();
  scope.move("repo", "kind", "current", "previous");
  expect(scope.get("repo", "kind", "previous")).toBe("changed");
  checkTotals();
  expect(() =>
    scope.transaction(() => {
      scope.clear();
      scope.set("repo", "kind", "replacement", "uncommitted");
      throw Error("rollback");
    }),
  ).toThrow("rollback");
  checkTotals();
  db.pruneExpired();
  checkTotals();
  scope.forget("repo");
  db.scope("two").clear();
  checkTotals();
});
