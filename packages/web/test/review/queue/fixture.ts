import type { ApiClient } from "@workspace/core/contracts";
import type { PullSummary } from "@workspace/core/repositories";
import type { PullFilterTag } from "@workspace/core/workspace-preferences";
import { vi } from "vitest";
import { shallowRef } from "vue";
import { createPullQueue } from "../../../src/review/queue/pull-queue";

export const pr = (number: number, headCommit = "a"): PullSummary => ({
  number,
  title: `Change ${number}`,
  author: "Reviewer",
  source: "topic",
  target: "main",
  headCommit,
});

export const repository = "https://github.com/example/project";
export function setup(
  selected?: () => PullSummary | undefined,
  url = repository,
  refreshBranches?: (signal: AbortSignal) => Promise<void>,
) {
  const api = {
    listPullRequests: vi.fn<ApiClient["listPullRequests"]>(),
    getOpenPull: vi.fn<ApiClient["getOpenPull"]>(),
  };
  const changed = vi.fn();
  const tags = shallowRef<PullFilterTag[]>([]);
  const queue = createPullQueue(
    api,
    url,
    "model",
    "medium",
    changed,
    {
      read: () => tags.value,
      save: async (next) => {
        tags.value = next;
      },
    },
    selected,
    undefined,
    undefined,
    refreshBranches && {
      refreshHeads: refreshBranches,
      cooldown: { retryAt: 0 },
    },
  );
  return { api, queue, changed };
}
