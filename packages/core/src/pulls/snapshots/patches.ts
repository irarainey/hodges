import { createHash } from "node:crypto";
import { RepositoryError } from "../../repository/errors";
import { excludedFileCategory } from "../../review/reports/risk";
import type { FileSummary } from "../context";

export interface ProviderFile {
  file: FileSummary;
  row: Record<string, unknown>;
  githubPage?: number;
  gitlabDiff?: {
    page: number;
    commit?: string;
    lines?: { additions: number; deletions: number };
  };
  before?: unknown;
  after?: unknown;
}

function evidenceKey({ file, row }: ProviderFile) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        file.status,
        file.previousPath,
        row.sha,
        row.additions,
        row.deletions,
        row.patchId,
      ]),
    )
    .update(typeof row.patch === "string" ? row.patch : "", "utf16le")
    .digest("hex");
}

export function retainPatches(entries: ProviderFile[], remaining: number) {
  const deferred = new Map<ProviderFile, string>();
  for (const entry of entries) {
    if (excludedFileCategory(entry.file.path)) {
      entry.row = {};
      continue;
    }
    if (entry.githubPage === undefined || typeof entry.row.patch !== "string")
      continue;
    if (entry.row.patch.length <= remaining)
      remaining -= entry.row.patch.length;
    else {
      deferred.set(entry, evidenceKey(entry));
      entry.row = {};
    }
  }
  return deferred;
}

// Concurrent workers share a single refill. Bind it to the evidence seen on
// open: another push can arrive after the initial revision check.
export function deferredEntryReader(
  deferred: ReturnType<typeof retainPatches>,
  load: (page: number) => Promise<ProviderFile[]>,
  saved?: (path: string) => ProviderFile | undefined,
) {
  if (!deferred.size) return;
  const loading = new Map<number, Promise<Map<string, ProviderFile>>>();
  return async (entry: ProviderFile) => {
    const page = entry.githubPage;
    const key = deferred.get(entry);
    if (page === undefined || key === undefined) return entry;
    const stored = saved?.(entry.file.path);
    if (stored && evidenceKey(stored) === key) return stored;
    let ready = loading.get(page);
    if (!ready) {
      ready = load(page).then(
        (entries) => new Map(entries.map((e) => [e.file.path, e])),
      );
      loading.set(page, ready);
    }
    const current = await ready;
    const fresh = current.get(entry.file.path);
    if (!fresh || evidenceKey(fresh) !== key)
      throw new RepositoryError(
        "The PR changed while it was being reviewed. Refresh and review the new revision.",
      );
    current.delete(entry.file.path);
    return fresh;
  };
}
