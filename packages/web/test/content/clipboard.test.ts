import { afterEach, expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { webActivity } from "../../src/api/activity";
import { copyText } from "../../src/content/clipboard";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("copies the exact message and logs outcomes without message or error text", async () => {
  const message = "Private draft\n\n```ts\nconst id = 'private-123';\n```";
  const records = captureActivity(webActivity);
  const writeText = vi
    .fn<(text: string) => Promise<void>>()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("private-provider-error"));
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });

  await copyText(message);
  expect(writeText).toHaveBeenCalledWith(message);
  await expect(copyText(message)).rejects.toThrow("private-provider-error");
  expect(records.map((record) => record.outcome)).toEqual([
    "started",
    "completed",
    "started",
    "failed",
  ]);
  expect(records.at(-1)).toMatchObject({
    action: "copyText",
    outcome: "failed",
  });
  expect(JSON.stringify(records)).not.toMatch(/private/i);
});

it("supplies plain text for the desktop copy gesture and removes its handler afterwards", async () => {
  const records = captureActivity(webActivity);
  const setData = vi.fn();
  const copy = () =>
    Object.assign(new Event("copy", { cancelable: true }), {
      clipboardData: { setData },
    });
  const doc = Object.assign(new EventTarget(), {
    execCommand: (command: string): boolean =>
      command === "copy" && !doc.dispatchEvent(copy()),
  });
  vi.stubGlobal("window", { desktopApi: {} });
  vi.stubGlobal("document", doc);

  await copyText("private desktop answer");
  expect(setData).toHaveBeenCalledWith("text/plain", "private desktop answer");
  expect(doc.dispatchEvent(copy())).toBe(true);
  expect(setData).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(records)).not.toContain("private");
});
