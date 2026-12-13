import { randomUUID } from "node:crypto";
import { digest, profileKey } from "../cache/profile";
import type { CacheScope } from "../cache/sqlite-store";
import type { ReviewChats } from "../chat/review-chats";
import type { Credentials } from "../contracts/account";
import type { BranchComparison } from "../contracts/branches";
import type { CachedFileReport, PullReport } from "../contracts/reports";
import type { ReviewGuidance } from "../contracts/review-options";
import type { RepositoryGrant } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import {
  validateReviewLength,
  validateReviewModelProfile,
} from "../review/models/policy";
import { excludedFileCategory } from "../review/reports/risk";
import { branchChatContexts } from "./chat-contexts";
import { getBranchComparison, verifyBranchComparison } from "./comparison";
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

interface SavedReview {
  generation: string;
  writer: string;
  files: CachedFileReport[];
  overview?: PullReport;
}

export function branchReviewCache(
  repo: string,
  credentials: Credentials,
  comparison: BranchComparison,
  { store, model, length, guidance }: ReturnType<typeof branchSettings>,
) {
  if (!store) return;
  const kind = "branch-assessment-v1";
  const key = digest([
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
    credentials.mode === "byok"
      ? [credentials.provider, credentials.baseUrl, credentials.model]
      : credentials.mode,
    profileKey(model, length, guidance),
  ]);
  const read = () => store.get<SavedReview>(repo, kind, key);
  const write = (value: SavedReview) => store.set(repo, kind, key, value);

  function verified(
    saved: SavedReview | undefined,
  ): BranchComparison["cached"] {
    if (!saved) return;
    const listed = new Map(
      comparison.files.items.map((file) => [file.path, file]),
    );
    const files = saved.files.filter((file) => {
      const current = listed.get(file.path);
      return (
        current?.fingerprint &&
        !current.partial &&
        !excludedFileCategory(file.path) &&
        current.fingerprint === file.fingerprint &&
        !file.report.previous &&
        file.report.reviewedHead === comparison.head
      );
    });
    const overview =
      saved.files.length === files.length ? saved.overview : undefined;
    if (files.length || overview)
      return { files, ...(overview && { overview }) };
  }
  return {
    has: () => store.has(repo, kind, key),
    verified: () => verified(read()),
    begin(scope: "all" | "overview" | "file", path?: string) {
      const writer = randomUUID();
      const state = store.transaction(() => {
        const previous = read();
        const saved = scope !== "all" ? verified(previous) : undefined;
        const next: SavedReview = {
          generation:
            scope === "all" ? writer : (previous?.generation ?? writer),
          writer,
          files:
            scope === "all"
              ? []
              : (saved?.files ?? []).filter((file) => file.path !== path),
        };
        // Starting new work invalidates the old overview even if the run fails.
        write(next);
        return next;
      });
      return {
        prior: new Map(state.files.map((file) => [file.path, file])),
        save(files: CachedFileReport[], overview?: PullReport) {
          store.transaction(() => {
            const current = read();
            if (
              current?.generation !== state.generation ||
              (scope !== "file" && current.writer !== writer)
            )
              throw new RepositoryError(branchErrors.superseded);
            // Independent file jobs can finish in either order. Never let an
            // older whole-branch job re-publish an overview after a file changed.
            write({
              generation: state.generation,
              writer,
              files:
                scope === "file"
                  ? [
                      ...current.files.filter((file) => file.path !== path),
                      ...files,
                    ]
                  : files,
              ...(overview && { overview }),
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
  const cache = branchReviewCache(grant.url, credentials, comparison, profile);
  if (!cache?.has()) return comparison;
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
    if (cached.overview)
      cached.overview = contexts.overview(cached.overview, cached.files);
  }
  return cached ? { ...comparison, cached } : comparison;
}
