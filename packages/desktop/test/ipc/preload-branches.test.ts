import { StaleFileDiffError } from "@workspace/core/repositories";
import { expect, it } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { loggedWebClient, webActivity } from "../../../web/src/api/activity";
import { IpcApiClient } from "../../../web/src/api/ipc";
import { channels } from "../../src/ipc/channels";
import { bridge, mock } from "./bridge-fixture";

it("validates branch replies, preserves stale errors, and cancels only the selected branch review", async () => {
  const logs = captureActivity(webActivity);
  const api = loggedWebClient(new IpcApiClient(bridge));
  const url = "private-repo",
    branch = "private-branch",
    revision = "a".repeat(64);
  const controller = new AbortController();
  const page = { branches: [branch], more: false, defaultBranch: "main" };
  mock.invoke
    .mockResolvedValueOnce({ value: page })
    .mockResolvedValueOnce({ value: page })
    .mockResolvedValueOnce({ error: "private-error", staleFileDiff: true });
  await expect(api.listBranches(url, 2, controller.signal)).resolves.toEqual(
    page,
  );
  await expect(
    api.getBranchComparison(url, branch, controller.signal),
  ).rejects.toThrow("Invalid branch comparison");
  const review = () =>
    api.reviewBranch(
      url,
      branch,
      revision,
      controller.signal,
      "private-model",
      "short",
    );
  await expect(review()).rejects.toBeInstanceOf(StaleFileDiffError);
  let release!: () => void;
  mock.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ value: {} });
      }),
  );
  const pending = review();
  controller.abort();
  release();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  const id = mock.invoke.mock.lastCall?.[1].id;
  expect(mock.send.mock.calls).toEqual([[channels.cancel, id]]);
  expect(mock.invoke.mock.calls).toMatchObject([
    [channels.listBranches, { url, page: 2 }],
    [channels.getBranchComparison, { url, branch }],
    [channels.reviewBranch, { url, branch, revision }],
    [
      channels.reviewBranch,
      { id, url, branch, revision, model: "private-model", length: "short" },
    ],
  ]);
  expect(
    logs
      .map(({ action, outcome }) => [action, outcome])
      .filter(([_, outcome]) => outcome !== "started"),
  ).toEqual([
    ["listBranches", "completed"],
    ["getBranchComparison", "failed"],
    ["reviewBranch", "failed"],
    ["reviewBranch", "cancelled"],
  ]);
  expect(JSON.stringify(logs)).not.toMatch(/private-|a{64}/);
  expect(JSON.stringify(logs)).not.toContain(id);
});
