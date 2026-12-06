import type { CacheScope } from "../cache/sqlite-store";
import { confirmCommitRead } from "./commit-access";
import { isGitObjectId } from "./object-id";
import type { repositoryReader } from "./reader";

// One access proof per commit per operation, never across sessions or requests.
export function immutableReads(
  scope: CacheScope,
  repository: string,
  root: URL,
  reader: ReturnType<typeof repositoryReader>,
  signal?: AbortSignal,
) {
  const proofs = new Map<string, Promise<void>>();
  const pending = new Map<string, Promise<unknown>>();
  function check(sha: string) {
    let proof = proofs.get(sha);
    if (!proof) {
      proof = confirmCommitRead(reader, root, sha);
      proofs.set(sha, proof);
    }
    return proof;
  }
  const kind = JSON.stringify(["git-object-v1", root.href]);
  function save<T>(key: string, value: T) {
    signal?.throwIfAborted();
    scope.set(repository, kind, key, value, undefined, 8 * 1024 * 1024);
  }
  async function read<T>(
    sha: string,
    resource: string,
    load: () => Promise<T>,
  ): Promise<T> {
    if (!isGitObjectId(sha)) return load();
    signal?.throwIfAborted();
    const key = JSON.stringify([sha, resource]);
    // The host-defined resource key identifies one payload type, as on disk.
    const loading = pending.get(key);
    if (loading) return loading as Promise<T>;
    const hit = scope.get<T>(repository, kind, key);
    if (hit !== undefined) {
      await check(sha);
      signal?.throwIfAborted();
      return hit;
    }
    const reading = load()
      .then((value) => {
        if (value !== undefined) save(key, value);
        return value;
      })
      .finally(() => pending.delete(key));
    pending.set(key, reading);
    return reading;
  }
  return { read, check, scope, repository, signal };
}
