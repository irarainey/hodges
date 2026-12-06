import { createHash } from "node:crypto";
import { RepositoryError } from "../../repository/errors";
import type { PullContext } from "../context";
import type { ProviderFile } from "./patches";

const kind = "verified-patch-body-v1";

// The digest comes from a provider file entry, never from a renderer request.
export function savePatchBody(
  ctx: PullContext,
  entry: ProviderFile,
  patch: unknown,
) {
  const cache = ctx.immutable;
  const hash = entry.row.patchId;
  if (
    !cache ||
    !entry.row.clipped ||
    typeof hash !== "string" ||
    typeof patch !== "string"
  )
    return;
  cache.signal?.throwIfAborted();
  if (!cache.scope.has(cache.repository, kind, hash))
    cache.scope.set(
      cache.repository,
      kind,
      hash,
      patch,
      undefined,
      8 * 1024 * 1024,
    );
}

export function savedPatchBody(ctx: PullContext, entry: ProviderFile) {
  const cache = ctx.immutable;
  const hash = entry.row.patchId;
  if (!cache || typeof hash !== "string") return;
  const patch = cache.scope.get<string>(cache.repository, kind, hash);
  if (
    patch !== undefined &&
    createHash("sha256").update(patch).digest("hex") !== hash
  )
    throw new RepositoryError("The saved diff does not match the listed file.");
  return patch;
}
