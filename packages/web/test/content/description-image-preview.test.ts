import { expect, it, onTestFinished, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import { useDescriptionImagePreview } from "../../src/content/description-image-preview";
import { deferred } from "../workspace/fixture";

function preview(
  automatic: boolean,
  read: (
    signal: AbortSignal,
    fresh: boolean,
    onCached: (preview: string) => void,
  ) => Promise<string>,
  onCheckingCached = vi.fn<(checking: boolean) => void>(),
) {
  const enabled = ref(automatic);
  const visible = ref(false);
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  const state = scope.run(() =>
    useDescriptionImagePreview(enabled, visible, read, onCheckingCached),
  );
  if (!state) throw new Error("Missing preview");
  return { enabled, visible, stop: () => scope.stop(), ...state };
}

it("loads a visible image automatically, but leaves failures for an explicit retry", async () => {
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValue("preview");
  const state = preview(true, read);
  expect(read).not.toHaveBeenCalled();
  state.visible.value = true;
  await nextTick();
  expect(state.error.value).toBe("Unavailable");
  state.visible.value = false;
  await nextTick();
  state.visible.value = true;
  await nextTick();
  expect(read).toHaveBeenCalledTimes(1);
  await state.load();
  expect(state.image.value).toBe("preview");
});

it("does not fetch an opted-out image until requested, even when another image is shown", async () => {
  const read = vi.fn().mockResolvedValue("preview");
  const first = preview(false, read),
    second = preview(false, read);
  first.visible.value = true;
  second.visible.value = true;
  await nextTick();
  expect(read).not.toHaveBeenCalled();
  await first.load();
  expect(first.image.value).toBe("preview");
  expect(second.image.value).toBe("");
  expect(read).toHaveBeenCalledTimes(1);
  second.enabled.value = true;
  await nextTick();
  expect(second.image.value).toBe("preview");
  second.enabled.value = false;
  await nextTick();
  expect(second.image.value).toBe("");
});

it("displays the provisional preview while the check is pending, then replaces it in place", async () => {
  const updated = deferred<string>();
  const state = preview(false, (_signal, _fresh, onCached) => {
    onCached("previous");
    return updated.promise;
  });
  const checking = state.load();
  expect(state.image.value).toBe("previous");
  expect(state.loading.value).toBe(true);
  updated.resolve("updated");
  await checking;
  expect(state.image.value).toBe("updated");
  expect(state.loading.value).toBe(false);
});

it("removes a provisional preview when the live check fails", async () => {
  const report = vi.fn<(checking: boolean) => void>();
  const state = preview(
    false,
    async (_signal, _fresh, onCached) => {
      onCached("previous");
      throw new Error("Image removed");
    },
    report,
  );
  const checking = state.load();
  expect(state.image.value).toBe("previous");
  await checking;
  expect(state.image.value).toBe("");
  expect(state.error.value).toBe("Image removed");
  expect(report.mock.calls).toEqual([[true], [false]]);
});

it("reports overlapping cached checks until the last preview closes, excluding initial loads", async () => {
  const first = deferred<string>();
  const second = deferred<string>();
  const cold = deferred<string>();
  const report = vi.fn<(checking: boolean) => void>();
  const cachedRead = (result: Promise<string>) =>
    preview(
      false,
      (_signal, _fresh, onCached) => {
        onCached("previous");
        return result;
      },
      report,
    );
  const one = cachedRead(first.promise);
  const two = cachedRead(second.promise);
  const checking = [one.load(), two.load()];
  const loading = preview(false, () => cold.promise, report).load();
  await nextTick();
  expect(report.mock.calls).toEqual([[true], [true]]);
  first.resolve("updated");
  await checking[0];
  expect(report.mock.calls).toEqual([[true], [true], [false]]);
  two.stop();
  expect(report.mock.calls).toEqual([[true], [true], [false], [false]]);
  second.resolve("late");
  cold.resolve("current");
  await Promise.all([...checking, loading]);
  expect(report).toHaveBeenCalledTimes(4);
});

it("requests fresh bytes on explicit retry after a decode error, even if the first retry fails", async () => {
  const read = vi
    .fn<(signal: AbortSignal, fresh: boolean) => Promise<string>>()
    .mockResolvedValueOnce("unreadable")
    .mockRejectedValueOnce(new Error("Disconnected"))
    .mockResolvedValueOnce("recovered");
  const state = preview(false, read);
  await state.load();
  state.unreadable();
  expect(state.image.value).toBe("");
  expect(read).toHaveBeenCalledTimes(1);
  await state.load();
  expect(state.error.value).toBe("Disconnected");
  await state.load();
  expect(state.image.value).toBe("recovered");
  expect(read.mock.calls.map(([, fresh]) => fresh)).toEqual([
    false,
    true,
    true,
  ]);
});

it("aborts an automatic fetch on opt-out and ignores its late reply during a manual load", async () => {
  const auto = deferred<string>(),
    manual = deferred<string>();
  const read = vi
    .fn<(signal: AbortSignal) => Promise<string>>()
    .mockReturnValueOnce(auto.promise)
    .mockReturnValueOnce(manual.promise);
  const state = preview(true, read);
  state.visible.value = true;
  await nextTick();
  state.enabled.value = false;
  await nextTick();
  expect(read.mock.calls[0][0].aborted).toBe(true);
  const requested = state.load();
  auto.resolve("old");
  await nextTick();
  expect(state.image.value).toBe("");
  expect(state.loading.value).toBe(true);
  manual.resolve("requested");
  await requested;
  expect(state.image.value).toBe("requested");
});
