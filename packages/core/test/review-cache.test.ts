import { expect, it } from "vitest";
import type { PullDetails } from "../src/pull-details";
import { ReviewCache } from "../src/review-cache";
import { fixtureScores } from "./risk-fixture";

const url = "https://github.com/example/repo";
const report = {
  level: "low",
  scores: fixtureScores(1),
  summary: "First review",
  rationale: "No risk",
} as const;
const file = { path: "guide.md", fingerprint: "guide-patch", report };
const details: PullDetails = {
  revision: "old",
  title: "Guide",
  description: "",
  commits: { items: [], truncated: false },
  files: { items: [{ path: file.path, status: "modified" }], truncated: false },
};

it("promotes previous revisions' reports only after matching the current patch, path and profile", () => {
  const cache = new ReviewCache();
  cache.fileWriter(url, 1, details.revision)(file);
  const next = { ...details, revision: "next" };
  expect(cache.restore(url, 1, next).cached).toBeUndefined();
  const snapshot = cache.beginPull(url, 1, next);
  expect(snapshot.files.size).toBe(0);
  expect(snapshot.reuseFile(file.path, "different patch")).toBeUndefined();
  expect(snapshot.reuseFile("renamed.md", file.fingerprint)).toBeUndefined();
  for (const scoped of [
    cache.beginPull(`${url}-other`, 1, next),
    cache.beginPull(url, 2, next),
    cache.beginPull(url, 1, next, "another-model"),
    cache.beginPull(url, 1, next, undefined, "short"),
    new ReviewCache().beginPull(url, 1, next),
  ]) {
    expect(scoped.reuseFile(file.path, file.fingerprint)).toBeUndefined();
  }
  expect(cache.restore(url, 1, next).cached).toBeUndefined();
  expect(snapshot.reuseFile(file.path, file.fingerprint)).toBe(file);
  expect(cache.restore(url, 1, next).cached?.files).toEqual([file]);
  expect(cache.restore(url, 1, details).cached).toBeUndefined();
});

it("drops the former aggregate immediately if the provider disproves a current fingerprint", () => {
  const cache = new ReviewCache();
  const run = cache.beginPull(url, 1, details);
  run.saveFile(file);
  run.savePull(report);
  const slow = cache.fileWriter(url, 1, details.revision);
  const retry = cache.beginPull(url, 1, details);
  expect(retry.reuseFile(file.path, "new patch")).toBeUndefined();
  slow(file);
  expect(cache.restore(url, 1, details).cached).toBeUndefined();
});

it("rejects stale synthesis and group writes across metadata changes, even if metadata reverts", () => {
  const cache = new ReviewCache();
  const old = cache.beginPull(url, 1, details);
  old.groups?.set("key", report);
  const changed = { ...details, title: "Different intent" };
  cache.restore(url, 1, changed, "other profile");
  cache.restore(url, 1, details);
  expect(() =>
    old.groups?.set("key", { ...report, summary: "Stale" }),
  ).toThrow();
  expect(() => old.savePull(report)).toThrow();
  expect(cache.restore(url, 1, details).cached).toBeUndefined();
  expect(cache.beginPull(url, 1, details).groups?.get("key")).toBe(report);
});

it("does not let an overlapping PR or older file writer overwrite an explicit file refresh", () => {
  const cache = new ReviewCache();
  const old = cache.beginPull(url, 1, details);
  old.saveFile(file);
  const slow = cache.fileWriter(url, 1, details.revision);
  const otherPath = cache.fileWriter(url, 1, details.revision);
  const fresh = { ...file, report: { ...report, summary: "New review" } };
  cache.fileWriter(url, 1, details.revision)(fresh);
  slow(file);
  otherPath({ ...file, path: "other.md", fingerprint: "other" });
  expect(() => old.saveFile(file)).toThrow();
  expect(() => old.savePull(report)).toThrow();
  expect(cache.restore(url, 1, details).cached?.files).toEqual([
    fresh,
    expect.objectContaining({ path: "other.md" }),
  ]);
  expect(cache.restore(url, 1, details).cached?.pull).toBeUndefined();
});

it("detaches writers even after a revision reverts or a repo grant is replaced", () => {
  const cache = new ReviewCache();
  const other = `${url}-other`;
  cache.beginPull(other, 1, details).saveFile(file);
  const writer = cache.fileWriter(url, 1, details.revision);
  const old = cache.beginPull(url, 1, details);
  cache.restore(url, 1, { ...details, revision: "next" });
  const current = cache.beginPull(url, 1, details);
  writer(file);
  expect(() => old.saveFile(file)).toThrow();
  expect(current.reuseFile(file.path, file.fingerprint)).toBeUndefined();
  current.saveFile(file);
  const revoked = cache.fileWriter(url, 1, details.revision);
  cache.forget(url);
  revoked(file);
  expect(() => current.savePull(report)).toThrow();
  expect(
    cache.beginPull(url, 1, details).reuseFile(file.path, file.fingerprint),
  ).toBeUndefined();
  expect(cache.restore(other, 1, details).cached?.files).toEqual([file]);
});

it("bounds restored files, historical fingerprints and group reports independently of input size", () => {
  const cache = new ReviewCache();
  const snapshot = cache.beginPull(url, 1, details);
  for (let index = 0; index < 300; index++) {
    const key = String(index);
    snapshot.saveFile({ path: key, fingerprint: key, report });
    snapshot.groups?.set(key, report);
  }
  expect(cache.restore(url, 1, details).cached?.files.length).toBeLessThan(300);
  const next = cache.beginPull(url, 1, { ...details, revision: "next" });
  expect(next.reuseFile("0", "0")).toBeUndefined();
  expect(next.reuseFile("299", "299")?.report).toBe(report);
  expect(next.groups?.get("0")).toBeUndefined();
  expect(next.groups?.get("299")).toBe(report);
});
