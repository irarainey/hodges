import { channels } from "../ipc/channels";
import { createDesktopBridge, type DesktopPort } from "../ipc/desktop-bridge";
import { brokerOrigin, operations } from "./operations";
import { sandboxReady } from "./sandbox";

function notice(text: string) {
  const alert = document.getElementById("native-notice");
  if (alert) alert.textContent = text;
}

async function start() {
  if (
    location.protocol !== "http:" ||
    location.hostname !== "127.0.0.1" ||
    location.pathname !== "/index.html" ||
    location.search ||
    !(await sandboxReady("workspace"))
  )
    throw new Error("Not the isolated desktop workspace.");

  const handshake = new MessageChannel();
  const endpoints = await new Promise<readonly MessagePort[]>(
    (resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Desktop broker unavailable.")),
        10000,
      );
      handshake.port1.onmessage = (event) => {
        clearTimeout(timer);
        handshake.port1.close();
        if (
          event.data !== "hodges-workspace-ready" ||
          event.ports.length !== operations.length + 1
        )
          reject(new Error("Invalid desktop capabilities."));
        else resolve(event.ports);
      };
      window.parent.postMessage("connect-hodges-workspace", brokerOrigin, [
        handshake.port2,
      ]);
    },
  );
  let sequence = 0;
  const pending = new Map<
    number,
    { resolve(value: unknown): void; reject(error: Error): void }
  >();
  const ports = new Map<string, MessagePort>();
  const listeners = new Map<
    string,
    Set<(id: string, value: unknown) => void>
  >();
  endpoints[0].onmessage = ({ data }) => {
    if (data.kind === "event")
      for (const receive of listeners.get(data.channel) ?? [])
        receive(data.id, data.value);
  };
  for (const [index, name] of operations.entries()) {
    const port = endpoints[index + 1];
    ports.set(name, port);
    port.onmessage = ({ data }) => {
      const waiter = pending.get(data.id);
      pending.delete(data.id);
      waiter?.resolve(data.value);
    };
  }
  const client: DesktopPort = {
    invoke(name, value) {
      const port = ports.get(name);
      if (!port)
        return Promise.reject(new Error("Desktop operation unavailable."));
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try {
          port.postMessage({ id, value });
        } catch {
          pending.delete(id);
          reject(new Error("Cannot send desktop operation."));
        }
      });
    },
    send(name, value) {
      void client.invoke(name, value).then(
        (result) => {
          if (result && typeof result === "object" && "desktopError" in result)
            notice("The desktop command could not be completed.");
        },
        () => notice("Cannot reach the desktop host."),
      );
    },
    subscribe<T>(name: string, receive: (id: string, value: T) => void) {
      const group = listeners.get(name) ?? new Set();
      listeners.set(name, group);
      const handler = (id: string, value: unknown) => receive(id, value as T);
      group.add(handler);
      return () => {
        group.delete(handler);
      };
    },
  };
  window.addEventListener("pagehide", () => {
    for (const port of endpoints) port.close();
    ports.clear();
    for (const waiter of pending.values())
      waiter.reject(new Error("Desktop document closed."));
    pending.clear();
    listeners.clear();
  });
  Object.defineProperty(window, "desktopApi", {
    value: Object.freeze(createDesktopBridge(client)),
  });
  let dragging = false;
  document.addEventListener("mousedown", (event) => {
    if (
      !event.isTrusted ||
      event.button !== 0 ||
      !(event.target instanceof Element) ||
      !event.target.closest(".titlebar") ||
      event.target.closest("nav, .controls, button, a")
    )
      return;
    dragging = event.detail !== 2;
    client.send(
      channels.windowControl,
      dragging ? "begin-caption-drag" : "toggle-maximize",
    );
  });
  function stopDrag() {
    if (dragging) client.send(channels.windowControl, "end-caption-drag");
    dragging = false;
  }
  document.addEventListener("mouseup", stopDrag);
  window.addEventListener("blur", stopDrag);
  for (const event of ["click", "auxclick"] as const)
    document.addEventListener(event, (e) => {
      if (e.defaultPrevented || e.button > 1 || !(e.target instanceof Element))
        return;
      const link = e.target.closest<HTMLAnchorElement>(
        'a[target="_blank"][href]',
      );
      if (link) {
        e.preventDefault();
        client.send("openExternal", link.href);
      }
    });
  window.open = (url) => {
    if (url) client.send("openExternal", String(url));
    return null;
  };
  await import("../../../web/src/app/main");
  // Let WebView2 paint the workspace before revealing the native window.
  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      client.send(channels.windowControl, "workspace-ready"),
    ),
  );
}
void start().catch(() =>
  notice(
    "Cannot open the isolated Hodges workspace. Close the window and restart Hodges.",
  ),
);
