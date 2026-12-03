import { webActivity } from "../api/activity";

// Desktop denies the async clipboard permission. A user-initiated Copy
// command can supply plain text without changing the selection or focus.
function copyCommand(text: string) {
  let supplied = false;
  function supply(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
    supplied = true;
  }
  const options = { capture: true };
  document.addEventListener("copy", supply, options);
  try {
    if (!document.execCommand("copy") || !supplied)
      throw new Error("Copy unavailable");
  } finally {
    document.removeEventListener("copy", supply, options);
  }
}

export async function copyText(text: string) {
  const finish = webActivity("copyText");
  try {
    if (window.desktopApi || !navigator.clipboard) copyCommand(text);
    else await navigator.clipboard.writeText(text);
    finish("completed");
  } catch (error) {
    finish("failed", undefined, error);
    throw error;
  }
}
