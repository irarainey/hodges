import { randomUUID } from "node:crypto";
import { digest, profileKey } from "../cache/profile";
import type { CacheScope } from "../cache/sqlite-store";
import type { ReviewChats } from "../chat/review-chats";
import type { Credentials } from "../contracts/account";
import type { BranchComparison, BranchFileBatch } from "../contracts/branches";
import type { CachedFileReport, PullReport } from "../contracts/reports";
import type { ReviewGuidance } from "../contracts/review-options";
import type { RepositoryGrant } from "../repository/address";
import { ReviewSupersededError } from "../repository/errors";
import {
  validateReviewLength,
  validateReviewModelProfile,
} from "../review/models/policy";
import { excludedFileCategory } from "../review/reports/risk";
import { rememberBranchCard } from "./card-index";
import { branchChatContexts, branchWitnesses } from "./chat-contexts";
import {
  getBranchComparison,
  verifyBranchComparison,
  verifyDeferredBranchFiles,
} from "./comparison";
import { branchErrors } from "./errors";
import type { BranchTarget } from "./refs";

export interface BranchReviewSettings {
  store?: CacheScope;
  chats?: ReviewChats;
  model?: unknown;
  length?: unknown;
  guidance?: ReviewGuidance;
  targetBranch?: BranchTarget;
}

export function branchSettings({
  model,
  length,
  guidance,
  store,
}: BranchReviewSettings) {
  return {
    model: validateReviewModelProfile(model),
    length: validateReviewLength(length),
    guidance,
    store,
  };
}

interface SavedReview extends BranchFileBatch {
  generation: string;
  writer: string;
  fileWriters?: Record<string, string>;
  overview?: PullReport;
  overviewWitness?: string;
}

export function branchReviewProfile(
  credentials: Credentials,
  { model, length, guidance }: ReturnType<typeof branchSettings>,
) {
  return [
    credentials.mode === "byok"
      ? [credentials.provider, credentials.baseUrl, credentials.model]
      : credentials.mode,
    profileKey(model, length, guidance),
  ];
}

export function branchReviewCache(
  repo: string,
  credentials: Credentials,
  comparison: BranchComparison,
  settings: ReturnType<typeof branchSettings>,
) {
  const { store } = settings;
  if (!store) return;
  const kind = "branch-assessment-v2";
  const profile = branchReviewProfile(credentials, settings);
  // Targeted reads and full comparisons address the same committed reports.
  // Access to those reports is checked against the evidence of the current read.
  const key = digest([comparison.revision, comparison.branch, ...profile]);
  const read = () => store.get<SavedReview>(repo, kind, key);
  const write = (value: SavedReview) => store.set(repo, kind, key, value);
  let witness: string | undefined;
  const overviewWitness = () =>
    (witness ??= branchWitnesses(comparison).overview);
  let legacyKey: string | undefined;
  const legacyKind = "branch-assessment-v1";
  const legacy = () =>
    (legacyKey ??= digest([
      comparison.revision,
      comparison.branch,
      comparison.files.truncated,
      comparison.files.items.map(
        ({ path, status, previousPath, partial, fingerprint }) => [
          path,
          status,
          previousPath,
          partial,
          fingerprint,
        ],
      ),
      comparison.commits,
      ...profile,
    ]));
  const migrate = () => {
    const saved = read();
    if (saved) return saved;
    const previous = store.get<SavedReview>(repo, legacyKind, legacy());
    if (!previous) return;
    const next = {
      ...previous,
      ...(previous.overview && { overviewWitness: overviewWitness() }),
    };
    write(next);
    store.delete(repo, legacyKind, legacy());
    return next;
  };

  function verified(
    saved: SavedReview | undefined,
  ): BranchComparison["cached"] {
    if (!saved) return;
    const listed = new Map(
      comparison.files.items.map((file) => [file.path, file]),
    );
    const matches = (file: CachedFileReport) => {
      const current = listed.get(file.path);
      return (
        current?.fingerprint &&
        (!current.partial || current.deferred) &&
        !excludedFileCategory(file.path) &&
        current.fingerprint === file.fingerprint &&
        !file.report.previous &&
        file.report.reviewedHead === comparison.head
      );
    };
    const files = saved.files.filter(matches);
    const retainedFiles = saved.retainedFiles?.filter(matches);
    const overview =
      saved.overview &&
      saved.files.length === files.length &&
      saved.overviewWitness === overviewWitness()
        ? saved.overview
        : undefined;
    if (files.length || retainedFiles?.length || overview)
      return {
        files,
        ...(retainedFiles?.length && { retainedFiles }),
        ...(overview && { overview }),
      };
  }
  return {
    has: () =>
      store.has(repo, kind, key) || store.has(repo, legacyKind, legacy()),
    savedPaths: () => {
      const saved = read() ?? store.transaction(migrate);
      return saved
        ? [...saved.files, ...(saved.retainedFiles ?? [])].map((f) => f.path)
        : [];
    },
    verified: () => verified(read() ?? store.transaction(migrate)),
    begin(scope: "all" | "overview" | "file", path?: string) {
      const writer = randomUUID();
      const state = store.transaction(() => {
        const previous = migrate();
        const next: SavedReview = {
          ...previous,
          generation:
            scope === "all" ? writer : (previous?.generation ?? writer),
          writer,
          fileWriters:
            path !== undefined
              ? { ...previous?.fileWriters, [path]: writer }
              : scope === "all"
                ? undefined
                : previous?.fileWriters,
          files: previous?.files ?? [],
        };
        // Reserve publication rights without removing the last successful review.
        write(next);
        return next;
      });
      const previous = scope === "file" ? undefined : verified(state);
      return {
        prior: new Map(
          [...(previous?.files ?? []), ...(previous?.retainedFiles ?? [])].map(
            (file) => [file.path, file],
          ),
        ),
        save(batch: BranchFileBatch, overview?: PullReport) {
          store.transaction(() => {
            const current = read();
            if (
              current?.generation !== state.generation ||
              (path !== undefined
                ? current.fileWriters?.[path] !== writer
                : current.writer !== writer)
            )
              throw new ReviewSupersededError(branchErrors.superseded);
            // Independent file jobs can finish in either order. Never let an
            // older whole-branch job re-publish an overview after a file changed.
            const fileWriters = { ...current.fileWriters };
            if (path !== undefined) delete fileWriters[path];
            const retainedFiles =
              scope === "file"
                ? current.retainedFiles?.filter((file) => file.path !== path)
                : batch.retainedFiles;
            write({
              generation: current.generation,
              writer,
              fileWriters,
              files:
                scope === "file"
                  ? [
                      ...current.files.filter((file) => file.path !== path),
                      ...batch.files,
                    ]
                  : batch.files,
              ...(retainedFiles?.length && { retainedFiles }),
              ...(overview && { overview, overviewWitness: overviewWitness() }),
            });
          });
        },
      };
    },
  };
}

export async function openBranchComparison(
  grant: RepositoryGrant,
  credentials: Credentials,
  branch: unknown,
  signal: AbortSignal,
  settings: BranchReviewSettings,
): Promise<BranchComparison> {
  const profile = branchSettings(settings);
  const comparison = await getBranchComparison(
    grant,
    credentials,
    branch,
    signal,
    settings.targetBranch,
  );
  signal.throwIfAborted();
  rememberBranchCard(settings.store, grant.url, comparison.branch);
  const cache = branchReviewCache(grant.url, credentials, comparison, profile);
  if (!cache?.has()) return comparison;
  await verifyDeferredBranchFiles(
    grant,
    credentials,
    comparison,
    cache.savedPaths(),
    signal,
  );
  await verifyBranchComparison(
    grant,
    credentials,
    comparison,
    signal,
    settings.targetBranch,
  );
  signal.throwIfAborted();
  // A concurrent file review can invalidate the saved overview during the
  // final provider check. Only publish what remains current after that check.
  const cached = cache.verified();
  if (cached && settings.chats) {
    const contexts = branchChatContexts(settings.chats, grant.url, comparison);
    cached.files = cached.files.map((file) => contexts.file(file));
    if (cached.retainedFiles)
      cached.retainedFiles = cached.retainedFiles.map((file) =>
        contexts.file(file),
      );
    if (cached.overview)
      cached.overview = contexts.overview(cached.overview, cached.files);
  }
  return cached ? { ...comparison, cached } : comparison;
}
