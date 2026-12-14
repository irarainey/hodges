import { EventEmitter } from "node:events";
import { afterEach, vi } from "vitest";
import { createDesktopBridge } from "../../src/ipc/desktop-bridge";

export const mock = {
  invoke: vi.fn(),
  send: vi.fn(),
};
export const events = new EventEmitter();
export const bridge = createDesktopBridge({
  ...mock,
  subscribe(channel, receive) {
    events.on(channel, receive);
    return () => events.off(channel, receive);
  },
});
afterEach(() => {
  mock.invoke.mockReset();
  mock.send.mockReset();
});
