import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished } from "vitest";
import { SqliteStore } from "../../src/cache/sqlite-store";

it("trims legacy scopes on startup and enforces the same budget across scope handles", () => {
  const dir = mkdtempSync(join(tmpdir(), "hodges-budget-"));
  const path = join(dir, "cache.sqlite");
  new SqliteStore(path).close();
  const seed = new DatabaseSync(path);
  // Exercise the existing byte index without writing hundreds of MiB to disk.
  const insert = seed.prepare(
    "INSERT INTO cache(scope,repo,kind,key,value,bytes,written,expires) VALUES(?,'repo','kind',?,'null',?,?,?)",
  );
  const budget = 128 * 1024 * 1024,
    expiry = Date.now() + 60_000;
  for (const scope of ["over", "near", "isolated"])
    insert.run(scope, "old", scope === "over" ? 64 : 8, 1, expiry);
  insert.run("over", "new", budget - 16, 2, expiry);
  insert.run("near", "new", budget - 16, 2, expiry);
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
});
