import type { DatabaseSync } from "node:sqlite";

// Only the active file generation is bound to a known revision. Upgrade its
// identical history copy too; older fingerprints and unversioned runs stay unknown.
export function backfillFileReviewHeads(db: DatabaseSync) {
  db.exec(`
    BEGIN IMMEDIATE;
    WITH current_files AS MATERIALIZED (
      SELECT f.rowid AS id, f.scope, f.repo, f.kind, f.value,
        CASE WHEN json_valid(h.value ->> '$.revision.id')
          THEN (h.value ->> '$.revision.id') ->> '$[0]' END AS sha
      FROM cache h JOIN cache f ON f.scope=h.scope AND f.repo=h.repo
        AND f.kind BETWEEN '["review-files",'||h.key||',' AND '["review-files",'||h.key||','||char(0x10ffff)
        AND f.kind ->> '$[3]' = h.value ->> '$.fileGeneration'
      WHERE h.kind='review-head' AND f.value ->> '$.report.reviewedHead' IS NULL
    ), proven AS MATERIALIZED (
      SELECT * FROM current_files
      WHERE typeof(sha)='text' AND length(sha)=40 AND sha NOT GLOB '*[^0-9a-fA-F]*'
    ), copies AS (
      SELECT id, value, sha FROM proven
      UNION ALL
      SELECT hist.rowid, hist.value, f.sha FROM proven f JOIN cache hist
        ON hist.scope=f.scope AND hist.repo=f.repo
        AND hist.kind=json_array('review-history',f.kind ->> '$[1]',f.kind ->> '$[2]')
        AND hist.key=f.value ->> '$.fingerprint' AND hist.value=f.value
    ), upgraded AS (
      SELECT id, json_set(value,'$.report.reviewedHead',sha) AS payload FROM copies
    )
    UPDATE cache SET value=u.payload, bytes=length(CAST(u.payload AS BLOB))
    FROM upgraded u WHERE cache.rowid=u.id;
    PRAGMA user_version=3;
    COMMIT;
  `);
}
