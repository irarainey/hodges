import type { DatabaseSync } from "node:sqlite";

// Keep totals in the same transaction as the rows, including bulk expiry,
// eviction and rollback. Only the upgrade needs to sum the entire cache.
export function addScopeTotals(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS cache_scope_totals (
      scope TEXT PRIMARY KEY NOT NULL, bytes INTEGER NOT NULL
    );
    INSERT OR REPLACE INTO cache_scope_totals SELECT scope,SUM(bytes) FROM cache GROUP BY scope;
    CREATE TRIGGER IF NOT EXISTS cache_size_insert AFTER INSERT ON cache BEGIN
      INSERT INTO cache_scope_totals VALUES(NEW.scope,NEW.bytes)
        ON CONFLICT(scope) DO UPDATE SET bytes=bytes+excluded.bytes;
    END;
    CREATE TRIGGER IF NOT EXISTS cache_size_update AFTER UPDATE OF bytes ON cache
      WHEN NEW.bytes<>OLD.bytes BEGIN
      UPDATE cache_scope_totals SET bytes=bytes+NEW.bytes-OLD.bytes WHERE scope=NEW.scope;
    END;
    CREATE TRIGGER IF NOT EXISTS cache_size_delete AFTER DELETE ON cache BEGIN
      UPDATE cache_scope_totals SET bytes=bytes-OLD.bytes WHERE scope=OLD.scope;
      DELETE FROM cache_scope_totals WHERE scope=OLD.scope AND bytes=0;
    END;
    PRAGMA user_version=4;
    COMMIT;
  `);
}
