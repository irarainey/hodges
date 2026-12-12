import type {
  PullReport,
  ReviewedPullDetails,
} from "@workspace/core/contracts";
import type { PullSummary } from "@workspace/core/repositories";
import { createPinia, disposePinia } from "pinia";
import { assert, onTestFinished, vi } from "vitest";
import { createApp, effectScope } from "vue";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { useSession } from "../../src/account/session";
import { HttpApiClient } from "../../src/api/http";
import { apiKey } from "../../src/api/injection";
import { usePreferences } from "../../src/preferences/preferences";
import { usePullWorkspace } from "../../src/workspace/pull-workspace";
import { useWorkspace } from "../../src/workspace/workspace";

export const repo = "https://github.com/example/first";

export const pr: PullSummary = {
  number: 7,
  title: "Change",
  author: "Reviewer",
  source: "topic",
  target: "main",
  headCommit: "a",
};

export const report = {
  level: "low",
  scores: fixtureScores(1),
  summary: "Updated text.\n\nOnly the wording changes.",
} satisfies PullReport;

export function data(revision: string): ReviewedPullDetails {
  return {
    title: pr.title,
    description: "",
    revision,
    snapshot: `snapshot-${revision}`,
    files: { items: [{ path: "a.ts", status: "modified" }], truncated: false },
    commits: { items: [], truncated: false },
  };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

export function launch(list?: HttpApiClient["listPullRequests"]) {
  vi.stubGlobal("localStorage", { getItem: () => null, removeItem: () => {} });
  const api = new HttpApiClient(vi.fn());
  vi.spyOn(api, "listPullRequests").mockImplementation(
    list ??
      (async () => ({
        items: [pr],
        more: false,
      })),
  );
  vi.spyOn(api, "getOpenPull").mockResolvedValue({ ...pr, headCommit: "b" });
  const getDetails = vi
    .spyOn(api, "getPullDetails")
    .mockResolvedValue(data("a"));
  const summarise = vi.spyOn(api, "summarisePull").mockResolvedValue(report);
  const pinia = createPinia();
  const app = createApp({}).provide(apiKey, api).use(pinia);
  useWorkspace(pinia).repositories = [repo];
  const session = useSession(pinia);
  session.status = {
    mode: "github",
    login: "reviewer",
    connectedRepositories: [repo, "https://github.com/example/second"],
  };
  const prefs = usePreferences(pinia);
  const scope = effectScope();
  onTestFinished(() => {
    scope.stop();
    disposePinia(pinia);
    vi.unstubAllGlobals();
  });
  function mountRepository(url: string) {
    const controller = scope.run(() =>
      app.runWithContext(() => usePullWorkspace(url)),
    );
    assert.isDefined(controller);
    return controller;
  }
  return {
    controller: mountRepository(repo),
    pinia,
    mountRepository,
    prefs,
    session,
    getDetails,
    summarise,
    api,
  };
}
