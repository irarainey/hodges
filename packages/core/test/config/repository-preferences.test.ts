import { expect, it, onTestFinished } from "vitest";
import { SqliteStore } from "../../src/cache/sqlite-store";
import {
  defaultPreferences,
  maxRepositoryReviewGuidanceChars,
  validateWorkspacePreferences,
  workspacePreferences,
} from "../../src/config/workspace-preferences";

const first = "https://github.com/acme/first";
const second = "https://gitlab.com/group/second";
function profile() {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const store = workspacePreferences(db.scope("profile"));
  for (const url of [first, second])
    store.update({ changes: { repository: { action: "add", url } } });
  return store;
}

it("edits settings independently by repository, preserves other fields, and forgets them on removal", () => {
  const store = profile();
  store.update({
    changes: {
      reviewGuidance: "Explain compatibility.",
      repositoryPreference: [
        {
          url: first,
          defaultBranch: "release/1",
          reviewGuidance: "  Explain migrations.  ",
        },
        { url: second, defaultBranch: "trunk" },
      ],
    },
  });
  expect(store.read()?.repositoryPreferences[first]).toEqual({
    defaultBranch: "release/1",
    reviewGuidance: "Explain migrations.",
  });
  store.update({
    changes: { repositoryPreference: { url: first, reviewGuidance: "" } },
  });
  expect(store.read()?.repositoryPreferences[first]).toEqual({
    defaultBranch: "release/1",
  });
  store.update({ changes: { repository: { action: "remove", url: first } } });
  expect(store.read()).toMatchObject({
    repositoryPreferences: { [second]: { defaultBranch: "trunk" } },
    reviewGuidance: "Explain compatibility.",
  });
  expect(store.read()?.repositoryPreferences[first]).toBeUndefined();
  expect(() =>
    store.update({
      changes: { repositoryPreference: { url: first, defaultBranch: "trunk" } },
    }),
  ).toThrow("no longer in the workspace");
});

it("rejects malformed or oversized edits atomically and supplies defaults for old profiles", () => {
  const { repositoryPreferences: _, ...old } = defaultPreferences();
  expect(validateWorkspacePreferences(old).repositoryPreferences).toEqual({});
  const store = profile();
  for (const invalid of [
    { defaultBranch: "main~1" },
    { reviewGuidance: "x".repeat(maxRepositoryReviewGuidanceChars + 1) },
    { reviewGuidance: 23 },
    { token: "not-a-preference" },
  ]) {
    expect(() =>
      store.update({
        changes: {
          repositoryPreference: [
            { url: first, defaultBranch: "develop" },
            { url: second, ...invalid },
          ],
        },
      }),
    ).toThrow();
    expect(store.read()?.repositoryPreferences).toEqual({});
    expect(() =>
      validateWorkspacePreferences({
        ...old,
        repositories: [second],
        repositoryPreferences: { [second]: invalid },
      }),
    ).toThrow();
  }
});
