import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import {
  highestReviewLevel,
  riskLevelsAscending,
} from "../review/reports/risk";
import { backfillFileReviewHeads } from "./file-head-upgrade";
import { addScopeTotals } from "./scope-budget-upgrade";

// Host-only. Neither credentials nor a caller-supplied URL are authority to
// choose a scope: the host supplies it after resolving its own session/vault.
export interface CacheScope {
  has(repo: string, kind: string, key: string): boolean;
  hasKind(repo: string, kind: string): boolean;
  existingKeys(repo: string, kind: string, keys: string[]): Set<string>;
  get<T>(repo: string, kind: string, key: string): T | undefined;
  history<T>(repo: string, kindPrefix: string): { value: T; written: number }[];
  fileHistoryProfiles(
    repo: string,
    number: number,
    kind: string,
    legacy: string,
  ): Map<string, boolean>;
  values<T>(repo: string, kind: string, keys?: string[]): T[];
  fileLevel(
    repo: string,
    kind: string,
    head: string,
  ): ReturnType<typeof highestReviewLevel>;
  latest<T>(
    repo: string,
    prefix: [kindPrefix: string] | [kind: string, keyPrefix: string],
    groupBy?: "path" | "id",
  ): T[];
  move(repo: string, kind: string, key: string, destination: string): void;
  set<T>(
    repo: string,
    kind: string,
    key: string,
    value: T,
    expiresAt?: number,
    maxBytes?: number,
  ): void;
  delete(repo: string, kind: string, key: string): void;
  retainListedReviews(
    repo: string,
    number: number,
    generation: string,
    paths: string[],
  ): void;
  clearReview(repo: string, number: number): void;
  forget(repo: string): void;
  clear(): void;
  transaction<T>(write: () => T): T;
}

const retention = 90 * 24 * 60 * 60 * 1000;
const scopeBudget = 128 * 1024 * 1024;
const fileReports = `instr(kind,'["review-files",')=1`;

export class SqliteStore {
  private readonly db: DatabaseSync;
  private readonly statements = new Map<string, StatementSync>();
  private writtenScopes?: Set<string>;
  private writes = 0;

  constructor(path: string) {
    if (path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      closeSync(openSync(path, "a", 0o600));
    }
    this.db = new DatabaseSync(path);
    try {
      // Replacing an archive key must fire the displaced row's DELETE trigger.
      this.db.exec(
        "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; PRAGMA recursive_triggers=ON;",
      );
      const version = this.db
        .prepare("PRAGMA user_version")
        .get()?.user_version;
      if (version === 0) {
        this.db.exec(`
          BEGIN IMMEDIATE;
          CREATE TABLE IF NOT EXISTS cache (
            scope TEXT NOT NULL, repo TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL,
            value TEXT NOT NULL, bytes INTEGER NOT NULL, written INTEGER NOT NULL, expires INTEGER NOT NULL,
            PRIMARY KEY(scope, repo, kind, key)
          );
          CREATE INDEX IF NOT EXISTS cache_expiry ON cache(expires);
          PRAGMA user_version=3;
          COMMIT;
        `);
      } else if (version === 1) {
        // Backfill only a generation-bound reviewed revision, or GitHub's
        // original PR stamp. Azure's lastMergeSourceCommit can lag its iteration.
        this.db.exec(`
          BEGIN IMMEDIATE;
          WITH heads AS (
            SELECT p.rowid AS id, p.value, CASE
              WHEN json_valid(h.value ->> '$.revision.id') THEN (h.value ->> '$.revision.id') ->> '$[0]'
              WHEN p.repo LIKE 'https://github.com/%' AND json_valid(p.value ->> '$.stamp')
                THEN (p.value ->> '$.stamp') ->> '$[0]'
            END AS sha
            FROM cache p LEFT JOIN cache h
              ON h.scope=p.scope AND h.repo=p.repo AND h.kind='review-head'
              AND h.key=CAST(p.key ->> '$[0]' AS TEXT)
              AND (h.value ->> '$.pullGeneration')=(p.key ->> '$[2]')
            WHERE p.kind='review-pull'
          ), upgraded AS (
            SELECT id, json_set(value,'$.reviewedHead',sha) AS payload FROM heads
            WHERE typeof(sha)='text' AND length(sha)=40 AND sha NOT GLOB '*[^0-9a-fA-F]*'
          )
          UPDATE cache SET value=u.payload, bytes=length(CAST(u.payload AS BLOB))
          FROM upgraded u WHERE cache.rowid=u.id;
          PRAGMA user_version=2;
          COMMIT;
        `);
      } else if (version !== 2 && version !== 3 && version !== 4)
        throw new Error("Unsupported Hodges database version.");
      if (version === 1 || version === 2) backfillFileReviewHeads(this.db);
      if (version !== 4) addScopeTotals(this.db);
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS cache_file_rating ON cache(
          scope,repo,kind,(value ->> '$.report.reviewedHead') COLLATE NOCASE,
          (value ->> '$.report.level'),expires
        ) WHERE ${fileReports};
        CREATE INDEX IF NOT EXISTS cache_scope_oldest ON cache(scope,written);
        DROP INDEX IF EXISTS cache_scope_size;
      `);
      this.transaction(() => {
        this.pruneExpired();
        for (const { scope, bytes } of this.sql(
          "SELECT scope,bytes FROM cache_scope_totals WHERE bytes>?",
        ).all(scopeBudget))
          this.trimScope(String(scope), Number(bytes) - scopeBudget);
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private sql(query: string) {
    let statement = this.statements.get(query);
    if (!statement) {
      statement = this.db.prepare(query);
      this.statements.set(query, statement);
    }
    return statement;
  }

  private trimScope(id: string, excess: number) {
    // The index supplies (written,rowid) order. Stop at the first row that
    // frees enough bytes; the surrounding transaction keeps this prefix stable.
    let count = 0;
    for (const row of this.sql(
      "SELECT bytes FROM cache WHERE scope=? ORDER BY written,rowid",
    ).iterate(id)) {
      count++;
      excess -= Number(row.bytes);
      if (excess <= 0) break;
    }
    this.sql(`DELETE FROM cache WHERE rowid IN (
      SELECT rowid FROM cache WHERE scope=? ORDER BY written,rowid LIMIT ?
    )`).run(id, count);
  }

  private transaction<T>(write: (scopes: Set<string>) => T): T {
    if (this.writtenScopes) return write(this.writtenScopes);
    this.db.exec("BEGIN IMMEDIATE");
    this.writtenScopes = new Set();
    try {
      const result = write(this.writtenScopes);
      const overBudget = this.sql(
        "SELECT bytes FROM cache_scope_totals WHERE scope=? AND bytes>?",
      );
      for (const scope of this.writtenScopes)
        if (overBudget.get(scope, scopeBudget)) {
          this.pruneExpired();
          const row = overBudget.get(scope, scopeBudget);
          if (row) this.trimScope(scope, Number(row.bytes) - scopeBudget);
        }
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    } finally {
      this.writtenScopes = undefined;
    }
  }

  scope(id: string, expiresAt?: number): CacheScope {
    const predicate = "scope=? AND repo=? AND kind=? AND key=?";
    const read = (value: unknown) => {
      if (typeof value !== "string")
        throw new Error("Invalid Hodges database entry.");
      return JSON.parse(value);
    };
    return {
      has: (repo, kind, key) =>
        !!this.sql(`SELECT 1 FROM cache WHERE ${predicate} AND expires>?`).get(
          id,
          repo,
          kind,
          key,
          Date.now(),
        ),
      hasKind: (repo, kind) =>
        !!this.sql(
          "SELECT 1 FROM cache WHERE scope=? AND repo=? AND kind=? AND expires>? LIMIT 1",
        ).get(id, repo, kind, Date.now()),
      existingKeys: (repo, kind, keys) =>
        new Set(
          keys.length
            ? this.sql(
                "SELECT key FROM cache WHERE scope=? AND repo=? AND kind=? AND key IN (SELECT value FROM json_each(?)) AND expires>?",
              )
                .all(id, repo, kind, JSON.stringify(keys), Date.now())
                .map((row) => String(row.key))
            : [],
        ),
      get: (repo, kind, key) => {
        const row = this.sql(
          `SELECT value FROM cache WHERE ${predicate} AND expires>?`,
        ).get(id, repo, kind, key, Date.now());
        return row && read(row.value);
      },
      history: (repo, prefix) =>
        this.sql(
          "SELECT value,written FROM cache WHERE scope=? AND repo=? AND kind BETWEEN ? AND ? AND expires>? ORDER BY written DESC,rowid DESC",
        )
          .all(id, repo, prefix, `${prefix}\u{10ffff}`, Date.now())
          .map((row) => ({
            value: read(row.value),
            written: Number(row.written),
          })),
      fileHistoryProfiles: (repo, number, kind, legacy) => {
        const prefix = `["review-history",${number},`;
        const rows =
          this.sql(`SELECT value ->> '$.path' AS path, MAX(kind IN (?,?)) AS compatible
          FROM cache WHERE scope=? AND repo=? AND kind BETWEEN ? AND ? AND expires>?
          GROUP BY path`).all(
            kind,
            legacy,
            id,
            repo,
            prefix,
            `${prefix}\u{10ffff}`,
            Date.now(),
          );
        return new Map(rows.map((row) => [String(row.path), !!row.compatible]));
      },
      values: (repo, kind, keys) =>
        (keys
          ? this.sql(
              "SELECT value FROM cache WHERE scope=? AND repo=? AND kind=? AND key IN (SELECT value FROM json_each(?)) AND expires>?",
            ).all(id, repo, kind, JSON.stringify(keys), Date.now())
          : this.sql(
              "SELECT value FROM cache WHERE scope=? AND repo=? AND kind=? AND expires>?",
            ).all(id, repo, kind, Date.now())
        ).map((row) => read(row.value)),
      fileLevel: (repo, kind, head) => {
        const rows =
          this.sql(`SELECT DISTINCT value ->> '$.report.level' AS level FROM cache
          WHERE scope=? AND repo=? AND kind=? AND expires>? AND (value ->> '$.report.reviewedHead') = ? COLLATE NOCASE AND ${fileReports}`).all(
            id,
            repo,
            kind,
            Date.now(),
            head,
          );
        const levels = new Set(rows.map((row) => row.level));
        return highestReviewLevel(
          [...riskLevelsAscending, "unrated" as const].filter((level) =>
            levels.has(level),
          ),
        );
      },
      latest: (repo, [kind, key], groupBy) => {
        // Fixed JSON prefixes delimit the PR number. Use index ranges, not a
        // scan of other repositories or a wildcard match on their identifiers.
        const range =
          "scope=? AND repo=? AND (kind,key) BETWEEN (?,?) AND (?,?) AND expires>?";
        const args = [
          id,
          repo,
          kind,
          key ?? "",
          key === undefined ? `${kind}\u{10ffff}` : kind,
          `${key ?? ""}\u{10ffff}`,
          Date.now(),
        ];
        const rows = groupBy
          ? this.sql(
              `SELECT value FROM (SELECT value, row_number() OVER (PARTITION BY json_extract(value, ?) ORDER BY written DESC,rowid DESC) rank FROM cache WHERE ${range}) WHERE rank=1`,
            ).all(`$.${groupBy}`, ...args)
          : this.sql(
              `SELECT value FROM cache WHERE ${range} ORDER BY written DESC,rowid DESC LIMIT 1`,
            ).all(...args);
        return rows.map((row) => read(row.value));
      },
      move: (repo, kind, key, destination) => {
        this.sql(`UPDATE OR REPLACE cache SET key=? WHERE ${predicate}`).run(
          destination,
          id,
          repo,
          kind,
          key,
        );
      },
      set: (repo, kind, key, value, until, maxBytes) => {
        const now = Date.now();
        const expires = Math.min(
          until ?? now + retention,
          expiresAt ?? Infinity,
        );
        const json = JSON.stringify(value);
        const bytes = Buffer.byteLength(json);
        if (maxBytes !== undefined && bytes > maxBytes) return;
        this.transaction((scopes) => {
          this.sql(`INSERT INTO cache(scope,repo,kind,key,value,bytes,written,expires) VALUES(?,?,?,?,?,?,?,?)
          ON CONFLICT(scope,repo,kind,key) DO UPDATE SET value=excluded.value, bytes=excluded.bytes, written=excluded.written, expires=excluded.expires`).run(
            id,
            repo,
            kind,
            key,
            json,
            bytes,
            now,
            expires,
          );
          scopes.add(id);
          if (++this.writes % 64 === 0) this.pruneExpired();
        });
      },
      delete: (repo, kind, key) => {
        this.sql(`DELETE FROM cache WHERE ${predicate}`).run(
          id,
          repo,
          kind,
          key,
        );
      },
      retainListedReviews: (repo, number, generation, paths) => {
        const prefix = `["review-files",${number},`;
        this.sql(`DELETE FROM cache WHERE scope=? AND repo=? AND kind BETWEEN ? AND ?
          AND kind ->> '$[3]' = ? AND key NOT IN (SELECT value FROM json_each(?))`).run(
          id,
          repo,
          prefix,
          `${prefix}\u{10ffff}`,
          generation,
          JSON.stringify(paths),
        );
      },
      clearReview: (repo, number) =>
        this.transaction(() => {
          for (const kind of [
            "review-head",
            "review-current-commit",
            "review-file-list",
          ])
            this.sql(`DELETE FROM cache WHERE ${predicate}`).run(
              id,
              repo,
              kind,
              String(number),
            );
          const prefix = `[${number},`;
          this.sql(
            "DELETE FROM cache WHERE scope=? AND repo=? AND kind='review-pull' AND key BETWEEN ? AND ?",
          ).run(id, repo, prefix, `${prefix}\u{10ffff}`);
          const remove = this.sql(
            "DELETE FROM cache WHERE scope=? AND repo=? AND kind BETWEEN ? AND ?",
          );
          for (const kind of ["review-files", "review-history"]) {
            const prefix = `["${kind}",${number},`;
            remove.run(id, repo, prefix, `${prefix}\u{10ffff}`);
          }
        }),
      forget: (repo) => {
        this.sql("DELETE FROM cache WHERE scope=? AND repo=?").run(id, repo);
      },
      clear: () => {
        this.sql("DELETE FROM cache WHERE scope=?").run(id);
      },
      transaction: (write) => this.transaction(write),
    };
  }

  pruneExpired() {
    this.sql("DELETE FROM cache WHERE expires<=?").run(Date.now());
  }

  close() {
    this.db.close();
  }
}
