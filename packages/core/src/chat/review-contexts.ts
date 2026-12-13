import { createHash, randomUUID } from "node:crypto";
import type { CacheScope } from "../cache/sqlite-store";
import {
  type ReviewedPullDetails,
  type ReviewReport,
  usedFileContents,
} from "../contracts/reports";
import { reviewMetadata } from "../review/reports/parse";
import {
  type ChatContext,
  chatKind,
  indexKind,
  type StoredChat,
} from "./conversation";

function stableId(report: ReviewReport, label: string, identity: unknown) {
  if (report.chatId) return report.chatId;
  const { chatId, previous, ...assessment } = report;
  // Revalidating the same patch on another head preserves its conversation.
  if ("reviewedHead" in assessment) delete assessment.reviewedHead;
  return createHash("sha256")
    .update(JSON.stringify([label, identity, assessment]))
    .digest("hex");
}

function saveContext(
  store: CacheScope,
  url: string,
  subject: number | string,
  id: string,
  report: ReviewReport,
  context: ChatContext,
) {
  store.set<StoredChat>(url, chatKind(subject), id, {
    ...context,
    report,
    updatedAt: Date.now(),
    turns: [],
  });
}

export function captureReviewChat<T extends ReviewReport>(
  store: CacheScope,
  url: string,
  subject: number | string,
  report: T,
  context: ChatContext,
  reuse?: { identity: unknown },
): T {
  const id = reuse
    ? stableId(report, context.label, reuse.identity)
    : randomUUID();
  if (reuse) {
    if (store.has(url, chatKind(subject), id))
      return report.chatId ? report : { ...report, chatId: id };
    store.delete(url, indexKind(subject), id);
  }
  saveContext(store, url, subject, id, report, context);
  return { ...report, chatId: id };
}

export function restoreReviewChats(
  store: CacheScope,
  url: string,
  number: number,
  details: ReviewedPullDetails,
) {
  const cached = details.cached;
  if (!cached) return;
  const contexts = new Map<string, () => void>();
  const linkedReports: ReviewReport[] = [];
  const bind = <T extends ReviewReport>(
    report: T,
    label: string,
    identity: unknown,
    head?: string,
    legacyFile?: ChatContext["legacyFile"],
  ) => {
    const id = stableId(report, label, identity);
    // Older or expired conversations can be rebuilt from the saved assessment,
    // but their former turns and discussion markers cannot be inferred.
    if (!contexts.has(id))
      contexts.set(id, () => {
        store.delete(url, indexKind(number), id);
        saveContext(store, url, number, id, report, {
          label,
          head,
          legacyFile,
          needsContents:
            label.startsWith("Commit ") ||
            !!report.coverage?.contextualFiles ||
            (!!report.findings && usedFileContents(report)),
          evidence: {
            savedReviewOnly: true,
            ...(!report.previous && { pr: reviewMetadata(details) }),
            ...(label === "PR review" &&
              !report.previous && {
                savedFileReviews: cached.files
                  .filter(
                    (file) =>
                      !file.report.previous &&
                      (!usedFileContents(file.report) ||
                        report.coverage?.contextualFiles),
                  )
                  .slice(0, 12)
                  .map((file) => ({
                    path: file.path.slice(0, 256),
                    risk: file.report.level,
                    summary: file.report.summary.slice(0, 500),
                  })),
              }),
          },
        });
      });
    const linked = { ...report, chatId: id };
    linkedReports.push(linked);
    return linked;
  };
  if (cached.pull)
    cached.pull = bind(
      cached.pull,
      "PR review",
      cached.outdatedHead ?? details.headCommit ?? details.revision,
      cached.outdatedHead ?? details.headCommit,
    );
  const files = cached.files.map(({ discussed: _, ...file }) => ({
    ...file,
    report: bind(
      file.report,
      `File: ${file.path}`,
      file.fingerprint,
      file.report.reviewedHead ??
        (file.report.previous ? undefined : details.headCommit),
      {
        path: file.path,
        fingerprint: file.fingerprint,
        revision: details.revision,
      },
    ),
  }));
  cached.commitHistory = cached.commitHistory?.map((entry) => ({
    ...entry,
    report: bind(
      entry.report,
      `Commit ${entry.id.slice(0, 8)}`,
      [entry.id, entry.reviewedAt],
      entry.id,
    ),
  }));
  cached.commits = cached.commits?.map((entry) => {
    if (!entry.report) return entry;
    const audit = cached.commitHistory?.find((item) => item.id === entry.id);
    return {
      id: entry.id,
      report: bind(
        entry.report,
        `Commit ${entry.id.slice(0, 8)}`,
        [entry.id, audit?.reviewedAt],
        entry.id,
      ),
    };
  });
  const ids = [...contexts.keys()];
  const transcripts = (keys: string[]) =>
    store.existingKeys(url, chatKind(number), keys);
  let existing = transcripts(ids);
  if (existing.size < ids.length) {
    const missing = ids.filter((id) => !existing.has(id));
    store.transaction(() => {
      // Another host may have restored a missing transcript before the write lock.
      const restored = transcripts(missing);
      for (const id of missing) if (!restored.has(id)) contexts.get(id)?.();
    });
    // Budget eviction runs at commit, after the transaction callback returns.
    existing = transcripts(ids);
  }
  const discussed = store.existingKeys(
    url,
    indexKind(number),
    files.map((file) => file.report.chatId),
  );
  cached.files = files.map((file) =>
    discussed.has(file.report.chatId) && existing.has(file.report.chatId)
      ? { ...file, discussed: true }
      : file,
  );
  if (existing.size < ids.length)
    for (const report of linkedReports)
      if (report.chatId && !existing.has(report.chatId)) delete report.chatId;
}
