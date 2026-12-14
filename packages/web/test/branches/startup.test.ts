import { mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  getBranchHead,
  openBranchComparison,
  reviewBranch,
} from "@workspace/core/branches";
import { SqliteStore } from "@workspace/core/sqlite-store";
import { workspacePreferences } from "@workspace/core/workspace-preferences";
import { expect, it, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import {
  branch,
  credentials,
  engine,
  grant,
  provider,
  request,
  signal,
} from "../../../core/test/branches/fixture";
import BranchSection from "../../src/branches/BranchSection.vue";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { launch } from "../workspace/fixture";

it("reopens the local database and fills followed branch cards on startup without opening or reviewing one", async () => {
  const { api, session, mountRepository } = launch();
  provider();
  const dir = mkdtempSync(join(tmpdir(), "hodges-branch-startup-"));
  const path = join(dir, "cache.sqlite");
  let db = new SqliteStore(path);
  try {
    const url = grant.url;
    const saved = workspacePreferences(db.scope("preferences"));
    saved.update({
      changes: {
        repository: { url, action: "add" },
        selectedRepository: url,
        autoRefreshPulls: false,
        autoSummarise: true,
      },
    });
    for (const name of [branch, "same-head", "release"])
      saved.update({
        changes: { selectedBranch: { url, name, action: "add" } },
      });
    const store = db.scope("reviews");
    const { revision } = await openBranchComparison(
      grant,
      credentials,
      branch,
      signal,
      { store },
    );
    const review = await reviewBranch(engine(), {
      ...request(revision),
      store,
    });
    await openBranchComparison(grant, credentials, "same-head", signal, {
      store,
    });
    db.close();
    db = new SqliteStore(path);

    vi.spyOn(api, "getPreferences").mockImplementation(async () =>
      workspacePreferences(db.scope("preferences")).read(),
    );
    vi.spyOn(api, "getBranchHead").mockImplementation((_url, name, signal) =>
      getBranchHead(
        grant,
        credentials,
        name,
        signal,
        undefined,
        db.scope("reviews"),
      ),
    );
    const comparisons = vi
      .spyOn(api, "getBranchComparison")
      .mockImplementation((_url, name, signal, model, length) =>
        openBranchComparison(grant, credentials, name, signal, {
          model,
          length,
          store: db.scope("reviews"),
        }),
      );
    const run = vi.spyOn(api, "reviewBranch");
    expect.assert(session.status);
    session.status.connectedRepositories = [url];
    await useWorkspaceProfile().load();
    const workspace = mountRepository(url);
    await vi.waitFor(() =>
      expect(workspace.pullQueue.value?.busy.value).toBeUndefined(),
    );
    const { branches } = workspace;
    expect(branches.card(branch)).toMatchObject({
      files: "3 files",
      commits: "1 commit",
      target: "trunk",
      level: review.overview.level,
    });
    expect(branches.card("same-head")).toMatchObject({
      files: "3 files",
      commits: "1 commit",
      status: "Not reviewed",
      level: undefined,
    });
    expect(branches.card("release").files).toBeUndefined();
    expect(comparisons.mock.calls.map(([, name]) => name).sort()).toEqual(
      [branch, "same-head"].sort(),
    );
    const html = await renderToString(
      createSSRApp({
        render: () => h(BranchSection, { controller: branches }),
      }),
    );
    expect(html).toContain("Overview risk");
    expect(html).toContain("3 files");
    expect(html).not.toContain('aria-pressed="true"');
    expect(branches.selected.value).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  } finally {
    db.close();
    unlinkSync(path);
    rmdirSync(dir);
  }
});
