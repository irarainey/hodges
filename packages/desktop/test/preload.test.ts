import { EventEmitter } from "node:events";
import type { DesktopBridge } from "@workspace/core/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { channels } from "../src/channels";

const mock = vi.hoisted(() => ({
  expose: vi.fn(),
  invoke: vi.fn(),
  send: vi.fn(),
}));
const events = new EventEmitter();
vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: mock.expose },
  ipcRenderer: Object.assign(events, { invoke: mock.invoke, send: mock.send }),
}));
await import("../src/preload");
const bridge = mock.expose.mock.calls[0]?.[1] as DesktopBridge;
afterEach(() => {
  mock.invoke.mockReset();
  mock.send.mockReset();
});

it("delivers the repository access explanation without Electron's invoke-error prefix and permits retry", async () => {
  const input = {
    url: "https://github.com/example/project",
    auth: "github",
  } as const;
  const message = "GitHub denied access to pull requests (HTTP 403).";
  mock.invoke
    .mockResolvedValueOnce({ error: message })
    .mockResolvedValueOnce({ value: input.url });
  await expect(bridge.connectRepository(input)).rejects.toMatchObject({
    message,
  });
  await expect(bridge.connectRepository(input)).resolves.toBe(input.url);
  expect(mock.invoke).toHaveBeenLastCalledWith(
    channels.connectRepository,
    input,
  );
});

it("handles a pre-aborted renderer signal without sending IPC", async () => {
  await expect(
    bridge.testConnection(vi.fn(), (abort) => abort()),
  ).rejects.toThrow();
  expect(mock.invoke).not.toHaveBeenCalled();
  expect(mock.send).not.toHaveBeenCalled();
  expect(events.listenerCount(channels.text)).toBe(0);
});

it("forwards only this request's text, drops events after cancel, and removes its listener", async () => {
  let fail = () => {};
  mock.invoke.mockReturnValue(
    new Promise<void>((_, reject) => {
      fail = () => reject(new Error("cancelled"));
    }),
  );
  const onText = vi.fn();
  const registerCancel = vi.fn<(abort: () => void) => void>();
  const done = bridge.testConnection(onText, registerCancel);
  const id = mock.invoke.mock.calls[0]?.[1];
  events.emit(channels.text, {}, "different", "ignored");
  events.emit(channels.text, {}, id, "hello");
  const abort = registerCancel.mock.calls[0]?.[0];
  abort?.();
  abort?.();
  events.emit(channels.text, {}, id, "late");
  fail();
  await expect(done).rejects.toThrow();
  expect(onText.mock.calls).toEqual([["hello"]]);
  expect(mock.send.mock.calls).toEqual([[channels.cancel, id]]);
  expect(events.listenerCount(channels.text)).toBe(0);
});
