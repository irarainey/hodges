import { afterEach, expect, it, vi } from "vitest";
import { copyText } from "../../src/content/clipboard";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("copies the exact message and logs outcomes without message or error text", async () => {
  const message = "Private draft\n\n```ts\nconst id = 'private-123';\n```";
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const writeText = vi
    .fn<(text: string) => Promise<void>>()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("private-provider-error"));
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });

  await copyText(message);
  expect(writeText).toHaveBeenCalledWith(message);
  await expect(copyText(message)).rejects.toThrow("private-provider-error");
  expect(info.mock.calls.map(([line]) => JSON.parse(line).outcome)).toEqual([
    "started",
    "completed",
    "started",
  ]);
  expect(JSON.parse(error.mock.calls[0][0])).toMatchObject({
    action: "copyText",
    outcome: "failed",
  });
  expect(JSON.stringify([info.mock.calls, error.mock.calls])).not.toMatch(
    /private/i,
  );
});

it("supplies plain text for the desktop copy gesture and removes its handler afterwards", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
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
  expect(JSON.stringify(info.mock.calls)).not.toContain("private");
});
