import { EventEmitter } from "node:events";
import type { DesktopBridge } from "@workspace/core/contracts";
import { afterEach, vi } from "vitest";

export const mock = {
  expose: vi.fn<(name: string, bridge: DesktopBridge) => void>(),
  invoke: vi.fn(),
  send: vi.fn(),
};
export const events = new EventEmitter();
vi.doMock("electron", () => ({
  contextBridge: { exposeInMainWorld: mock.expose },
  ipcRenderer: Object.assign(events, { invoke: mock.invoke, send: mock.send }),
}));
await import("../../src/ipc/preload");
export const [, bridge] = mock.expose.mock.calls[0];
afterEach(() => {
  mock.invoke.mockReset();
  mock.send.mockReset();
});
