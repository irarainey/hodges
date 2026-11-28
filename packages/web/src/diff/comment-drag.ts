import type { DiffLineRange } from "@workspace/core/repositories";

/** Capture only drags starting on a comment icon; leave normal text selection alone. */
export function bindCommentDrag(
  host: HTMLElement,
  rowAt: (event: PointerEvent, starting: boolean) => number | undefined,
  rangeFor: (first: number, last: number) => DiffLineRange | undefined,
  preview: (rows?: { first: number; last: number }) => void,
  open: (range: DiffLineRange) => void,
) {
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  let drag: { pointer: number; anchor: number } | undefined;
  function clear() {
    if (!drag) return;
    const { pointer } = drag;
    drag = undefined;
    if (host.hasPointerCapture(pointer)) host.releasePointerCapture(pointer);
    window.removeEventListener("keydown", cancelOnEscape, true);
    window.removeEventListener("blur", clear);
    preview();
  }
  function cancelOnEscape(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      clear();
    }
  }
  function update(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId) return;
    const row = rowAt(event, false);
    if (row === undefined) {
      preview();
      return;
    }
    const first = Math.min(drag.anchor, row),
      last = Math.max(drag.anchor, row);
    const range = rangeFor(first, last);
    preview(range ? { first, last } : undefined);
    return range;
  }
  host.addEventListener(
    "pointerdown",
    (event) => {
      if (drag || !event.isPrimary || event.button !== 0) return;
      const anchor = rowAt(event, true);
      if (anchor === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      drag = { pointer: event.pointerId, anchor };
      host.setPointerCapture(event.pointerId);
      window.addEventListener("keydown", cancelOnEscape, true);
      window.addEventListener("blur", clear);
      update(event);
    },
    options,
  );
  host.addEventListener("pointermove", update, options);
  host.addEventListener(
    "pointerup",
    (event) => {
      if (event.pointerId !== drag?.pointer || event.button !== 0) return;
      const range = update(event);
      clear();
      if (range) open(range);
    },
    options,
  );
  const cancel = (event: PointerEvent) => {
    if (drag?.pointer === event.pointerId) clear();
  };
  host.addEventListener("pointercancel", cancel, options);
  host.addEventListener("lostpointercapture", cancel, options);
  return {
    dispose() {
      clear();
      listeners.abort();
    },
  };
}
