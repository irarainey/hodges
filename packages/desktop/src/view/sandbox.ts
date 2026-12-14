const names = [
  "eventBridge",
  "hostBridge",
  "bunBridge",
  "internalBridge",
] as const;
interface NativeWindow extends Window {
  chrome?: { webview?: { hostObjects?: Record<string, Promise<unknown>> } };
  __electrobunSendToHost?: unknown;
  __electrobunEventBridge?: unknown;
  __electrobunInternalBridge?: unknown;
  __electrobunBunBridge?: unknown;
}

export async function sandboxReady(role: "broker" | "workspace") {
  const page: NativeWindow = window;
  if ("require" in page || "process" in page) return false;
  const objects = page.chrome?.webview?.hostObjects;
  const [event, ...privileged] = await Promise.allSettled(
    names.map(async (key) => objects?.[key]),
  );
  if (
    privileged.some((result) => result.status === "fulfilled" && result.value)
  )
    return false;
  const canSend = event.status === "fulfilled" && !!event.value;
  if (role === "broker")
    return (
      window === window.top &&
      canSend &&
      typeof page.__electrobunSendToHost === "function"
    );
  if (window === window.top || canSend) return false;
  // WebView2 injects the preload's JS shims into subframes, but not the
  // native host objects they wrap. Drop the shims before loading the UI.
  for (const key of [
    "__electrobunEventBridge",
    "__electrobunBunBridge",
    "__electrobunInternalBridge",
    "__electrobunSendToHost",
  ] as const) {
    if (!Reflect.deleteProperty(page, key) || page[key] !== undefined)
      return false;
  }
  try {
    void window.parent.document;
  } catch (error) {
    return error instanceof DOMException && error.name === "SecurityError";
  }
  return false;
}
