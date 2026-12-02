import { posix } from "node:path";
import type { FindingCheck, ReviewPatch } from "../../diff/patch";
import { removed } from "../../diff/preview";
import type { ProviderFile } from "../../pulls/snapshots/patches";
import { excludedFileCategory } from "../reports/risk";

const clean = (path: string) => path.replace(/^\/+/u, "");
const stem = (path: string) => posix.basename(path, posix.extname(path));
function mentions(text: string, path: string) {
  const name = posix.basename(path);
  return (
    text.includes(name) ||
    ["'", '"', "`"].some((q) => text.includes(`${q}${stem(path)}${q}`))
  );
}

// Follow literal local imports, not arbitrary strings, packages, URLs or model
// suggestions. Changed callers may also identify themselves in their own diff.
function imports(path: string, text: string) {
  const found = new Set<string>();
  const pattern =
    /(?:\b(?:from|import)\s*|\b(?:require|import)\s*\(\s*|#include\s*)["'](\.\.?\/[\w./-]+)["']/gu;
  for (const [, specifier] of text.matchAll(pattern)) {
    const resolved = posix.join(posix.dirname(clean(path)), specifier);
    if (
      !resolved.startsWith("../") &&
      !resolved.split("/").some((part) => part.startsWith("."))
    )
      found.add(resolved);
  }
  return found;
}

export async function findingContext(
  change: ReviewPatch,
  entries: readonly ProviderFile[],
  read: (path: string) => Promise<string | null | undefined>,
): Promise<FindingCheck["related"]> {
  const path = clean(change.path);
  const names = [
    path,
    ...(change.previousPath ? [clean(change.previousPath)] : []),
  ];
  const withoutExt = (p: string) =>
    p.slice(0, p.length - posix.extname(p).length);
  const matches = (refs: Set<string>, p: string) =>
    refs.has(p) || refs.has(withoutExt(p));
  const source = change.fileContext ?? change.patch;
  const refs = imports(path, source);
  const ranked: { path: string; rank: number }[] = [];
  for (const entry of entries) {
    const p = clean(entry.file.path);
    if (
      names.includes(p) ||
      excludedFileCategory(p) ||
      removed(entry.file.status)
    )
      continue;
    const patch =
      typeof entry.row.patch === "string" ? entry.row.patch.slice(0, 4096) : "";
    const caller = imports(p, patch);
    if (matches(refs, p)) ranked.push({ path: p, rank: 0 });
    else if (names.some((n) => matches(caller, n)))
      ranked.push({ path: p, rank: 1 });
    else if (mentions(source, p) || names.some((n) => mentions(patch, n)))
      ranked.push({ path: p, rank: 2 });
    else if (
      names.some(
        (n) => stem(p) === `${stem(n)}.test` || stem(p) === `${stem(n)}.spec`,
      )
    )
      ranked.push({ path: p, rank: 3 });
  }
  // An unchanged local dependency has no PR row. Restrict inferred reads to
  // source modules; never resolve extensionless imports to credential/config files.
  for (const ref of refs) {
    const ext = posix.extname(ref) || posix.extname(path);
    if (!/^\.(?:[cm]?[jt]sx?|vue|svelte|h|hpp)$/u.test(ext)) continue;
    ranked.push({ path: posix.extname(ref) ? ref : ref + ext, rank: 2 });
  }
  const paths = [
    ...new Set(
      ranked
        .sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path))
        .map((r) => r.path),
    ),
  ]
    .filter((p) => !names.includes(p) && p.length <= 512)
    .slice(0, 3);
  const related: FindingCheck["related"] = [];
  for (const p of paths) {
    const text = await read(p);
    if (!text) continue;
    const mention = text.indexOf(stem(path));
    const start = Math.max(0, Math.min(mention - 1000, text.length - 3000));
    related.push({
      path: p,
      text: text.slice(start, start + 3000),
      partial: text.length > 3000,
    });
  }
  return related;
}
