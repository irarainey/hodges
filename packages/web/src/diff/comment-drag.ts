/** Gutter drags make a selection; only a separate click may open the website. */
export function bindCommentDrag(
  host: HTMLElement,
  rowAt: (event: PointerEvent, starting: boolean) => number | undefined,
  select: (anchor: number, row: number | undefined) => void,
  activate: (row: number) => void,
) {
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  let drag:
    | {
        pointer: number;
        anchor: number;
        x: number;
        y: number;
        moved: boolean;
        row?: number;
      }
    | undefined;
  function release() {
    if (!drag) return;
    const { pointer } = drag;
    drag = undefined;
    if (host.hasPointerCapture(pointer)) host.releasePointerCapture(pointer);
    window.removeEventListener("keydown", cancelOnEscape, true);
    window.removeEventListener("blur", cancel);
  }
  function cancel() {
    if (drag?.moved) select(drag.anchor, undefined);
    release();
  }
  function cancelOnEscape(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  }
  function update(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId) return;
    const row = rowAt(event, false);
    if (
      !drag.moved &&
      row === drag.anchor &&
      Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4
    )
      return;
    if (!drag.moved || row !== drag.row) select(drag.anchor, row);
    drag.moved = true;
    drag.row = row;
  }
  host.addEventListener(
    "pointerdown",
    (event) => {
      if (drag || !event.isPrimary || event.button !== 0) return;
      const anchor = rowAt(event, true);
      if (anchor === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      drag = {
        pointer: event.pointerId,
        anchor,
        x: event.clientX,
        y: event.clientY,
        moved: false,
      };
      host.setPointerCapture(event.pointerId);
      window.addEventListener("keydown", cancelOnEscape, true);
      window.addEventListener("blur", cancel);
    },
    options,
  );
  host.addEventListener("pointermove", update, options);
  host.addEventListener(
    "pointerup",
    (event) => {
      if (event.pointerId !== drag?.pointer || event.button !== 0) return;
      update(event);
      const { moved, anchor } = drag;
      release();
      if (!moved) activate(anchor);
    },
    options,
  );
  const cancelPointer = (event: PointerEvent) => {
    if (drag?.pointer === event.pointerId) cancel();
  };
  host.addEventListener("pointercancel", cancelPointer, options);
  host.addEventListener("lostpointercapture", cancelPointer, options);
  return {
    dispose() {
      release();
      listeners.abort();
    },
  };
}
