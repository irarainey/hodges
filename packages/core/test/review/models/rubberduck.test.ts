import { expect, it, vi } from "vitest";
import { RepositoryAccessError } from "../../../src/repository/index";
import { reviewWithModels } from "../../../src/review/models/rubberduck";
import { SessionReviewSlots } from "../../../src/review/scheduler";

const models = ["lead", "second", "third"];
type Assess = (
  model: string | undefined,
  drafts?: readonly string[],
) => Promise<string>;
const panel = (assess: Assess, signal = new AbortController().signal) =>
  reviewWithModels<string>(models, new SessionReviewSlots(), signal, assess);

it("retries transient errors only on the failed reviewer, then combines successful drafts in preference order", async () => {
  let throttled = true;
  const calls = vi.fn<Assess>(async (model, drafts) => {
    if (model === "lead")
      throw Object.assign(Error(), { data: { statusCode: 404 } });
    if (model === "second" && throttled) {
      throttled = false;
      throw Object.assign(Error(), { data: { statusCode: 429 } });
    }
    return drafts?.join("+") ?? String(model);
  });
  await expect(panel(calls)).resolves.toEqual({
    value: "second+third",
    panelCoverage: { used: 2, selected: 3, reason: "unavailable" },
  });
  expect(calls.mock.calls.map(([id]) => id)).toEqual([
    "lead",
    "second",
    "third",
    "second",
    "second",
  ]);
});

it.each([
  [
    new Error("Timeout after 120000ms waiting for session.idle"),
    1,
    "reconciliation-timeout",
  ],
  [new Error("connection reset"), 4, "reconciliation-failed"],
] as const)(
  "keeps the validated primary review if reconciliation fails: %s",
  async (failure, attempts, reason) => {
    const combine = vi.fn(() => {
      throw failure;
    });
    const assess = vi.fn<Assess>(async (model, drafts) =>
      drafts ? combine() : String(model),
    );
    await expect(panel(assess)).resolves.toEqual({
      value: "lead",
      panelCoverage: { used: 1, selected: 3, reason },
    });
    expect(combine).toHaveBeenCalledTimes(attempts);
    expect(assess).toHaveBeenCalledTimes(3 + attempts);
  },
);

it("retries timeouts if there are no drafts and fails explicitly after three retries", async () => {
  const assess = vi.fn(async () => {
    throw new DOMException("Deadline expired", "TimeoutError");
  });
  await expect(panel(assess)).rejects.toThrow("timed out");
  expect(assess).toHaveBeenCalledTimes(12);
});

it("does not turn a repository access failure into a partial success", async () => {
  const error = new RepositoryAccessError("Access changed");
  const assess = vi.fn<Assess>(async (id) => {
    if (id === "second") throw error;
    return String(id);
  });
  await expect(panel(assess)).rejects.toBe(error);
  expect(assess).toHaveBeenCalledTimes(3);
});

it("cancels during backoff without retrying or publishing an already successful draft", async () => {
  const controller = new AbortController();
  const assess = vi.fn<Assess>(async (model) => {
    if (model !== "lead") throw Error("Provider unavailable");
    return model;
  });
  const result = panel(assess, controller.signal);
  await vi.waitFor(() => expect(assess).toHaveBeenCalledTimes(3));
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(assess).toHaveBeenCalledTimes(3);
});
