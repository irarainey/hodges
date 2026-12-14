import type { Delivery } from "../ipc/document";
import { operations } from "./operations";
import { sandboxReady } from "./sandbox";

// This document contains no Vue, repository content or third-party scripts.
interface BrokerWindow extends Window {
  __electrobunSendToHost(request: {
    grant: string;
    id: number;
    channel: string;
    value: unknown;
  }): void;
  hodgesConnect(grant: string, origin: string): void;
  hodgesReceive(grant: string, message: Delivery): void;
}
const broker = window as Window & Partial<BrokerWindow>;
const frame = document.createElement("iframe");
frame.title = "Hodges workspace";
// Vue handles form submissions in-page; the workspace CSP forbids form navigation.
frame.sandbox.add("allow-scripts", "allow-same-origin", "allow-forms");
frame.allow = "clipboard-write";
let grant: string | undefined;
let uiOrigin: string | undefined;
let sequence = 0;
const pending = new Map<number, { port: MessagePort; id: number }>();
const ports: MessagePort[] = [];
let events: MessagePort | undefined;

function disconnect() {
  grant = undefined;
  for (const port of ports) port.close();
  ports.length = 0;
  pending.clear();
}
window.addEventListener("pagehide", disconnect);
window.addEventListener("message", (event) => {
  if (
    !grant ||
    event.source !== frame.contentWindow ||
    event.origin !== uiOrigin ||
    event.data !== "connect-hodges-workspace" ||
    event.ports.length !== 1
  )
    return;
  if (events) {
    // A replacement UI document cannot inherit the previous document's work.
    disconnect();
    location.reload();
    return;
  }
  const updates = new MessageChannel();
  events = updates.port1;
  ports.push(events);
  const endpoints = [updates.port2];
  for (const operation of operations) {
    const { port1, port2 } = new MessageChannel();
    ports.push(port1);
    endpoints.push(port2);
    port1.onmessage = ({ data }) => {
      if (
        !grant ||
        !data ||
        typeof data !== "object" ||
        !Number.isSafeInteger(data.id) ||
        data.id < 1 ||
        Object.keys(data).some((key) => key !== "id" && key !== "value")
      )
        return;
      const id = ++sequence;
      pending.set(id, { port: port1, id: data.id });
      try {
        if (!broker.__electrobunSendToHost)
          throw new Error("Missing host bridge.");
        broker.__electrobunSendToHost({
          grant,
          id,
          channel: operation,
          value: data.value,
        });
      } catch {
        pending.delete(id);
        port1.postMessage({
          id: data.id,
          value: { desktopError: "Cannot reach the desktop host." },
        });
      }
    };
  }
  // Reply to the original document's private port, never the frame's next URL.
  event.ports[0].postMessage("hodges-workspace-ready", endpoints);
  event.ports[0].close();
});
broker.hodgesReceive = (owner, message) => {
  if (!grant || grant !== owner) return;
  if (message.kind === "event") events?.postMessage(message);
  else {
    const entry = pending.get(message.id);
    pending.delete(message.id);
    entry?.port.postMessage({ id: entry.id, value: message.value });
  }
};
broker.hodgesConnect = async (owner, origin) => {
  if (
    grant ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) ||
    !(await sandboxReady("broker"))
  ) {
    document.body.textContent = "The secure desktop bridge is unavailable.";
    return;
  }
  grant = owner;
  uiOrigin = origin;
  let loaded = false;
  frame.onload = () => {
    if (loaded) {
      disconnect();
      location.reload();
    }
    loaded = true;
  };
  frame.src = `${origin}/index.html`;
  document.body.replaceChildren(frame);
};
