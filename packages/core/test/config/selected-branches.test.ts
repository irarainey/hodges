import { expect, it, onTestFinished } from "vitest";
import { SqliteStore } from "../../src/cache/sqlite-store";
import {
  defaultPreferences,
  validateWorkspacePreferences,
  workspacePreferences,
} from "../../src/config/workspace-preferences";

it("keeps explicit picks per saved repository, restores them, and forgets them with the repository", () => {
  const store = new SqliteStore(":memory:");
  onTestFinished(() => store.close());
  const profile = workspacePreferences(store.scope("branch-selection"));
  const first = "https://github.com/acme/first";
  const second = "https://github.com/acme/second";
  const select = (url: string) =>
    profile.update({
      changes: { selectedBranch: { url, name: "feature/a", action: "add" } },
    });
  expect(() => select(first)).toThrow("no longer in the workspace");
  for (const url of [first, second]) {
    profile.update({ changes: { repository: { url, action: "add" } } });
    select(url);
    select(url);
  }
  expect(profile.read()?.selectedBranches).toEqual({
    [first]: ["feature/a"],
    [second]: ["feature/a"],
  });
  profile.update({ changes: { repository: { url: first, action: "remove" } } });
  expect(profile.read()?.selectedBranches).toEqual({ [second]: ["feature/a"] });
  profile.update({
    changes: {
      selectedBranch: { url: second, name: "feature/a", action: "remove" },
    },
  });
  expect(profile.read()?.selectedBranches).toEqual({});
});

it("loads older profiles with no branch selections and rejects imported revision expressions", () => {
  const { selectedBranches: _, ...old } = defaultPreferences();
  expect(validateWorkspacePreferences(old).selectedBranches).toEqual({});
  const url = "https://github.com/acme/repo";
  expect(() =>
    validateWorkspacePreferences({
      ...old,
      repositories: [url],
      selectedBranches: { [url]: ["main~1"] },
    }),
  ).toThrow("Invalid branch");
});
