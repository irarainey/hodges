import { shallowReactive, watch } from "vue";

export interface SelectedRows {
  first: number;
  last: number;
}

export function createDiffSelection() {
  return shallowReactive<{ active?: { pane: string; rows: SelectedRows } }>({});
}

/** Row selection is inclusive and independent of the editor's text caret. */
export function bindCommentDrag(
  host: HTMLElement,
  selection: ReturnType<typeof createDiffSelection>,
  pane: string,
  hitAt: (event: PointerEvent) => { row: number; icon: boolean } | undefined,
  paint: (rows?: SelectedRows) => void,
  open: (row: number, rows?: SelectedRows) => void,
) {
  const listeners = new AbortController();
  let stopGesture: (() => void) | undefined;
  const selected = () =>
    selection.active?.pane === pane ? selection.active.rows : undefined;
  const stopPaint = watch(selected, (rows) => paint(rows), {
    immediate: true,
    flush: "sync",
  });
  function remember(rows?: SelectedRows) {
    selection.active = rows ? { pane, rows } : undefined;
    if (!rows) paint(); // Also clear an uncommitted drag preview.
  }
  function selectionFor(row: number) {
    const rows = selected();
    return rows && row >= rows.first && row <= rows.last ? rows : undefined;
  }

  host.addEventListener(
    "pointerdown",
    (down) => {
      if (stopGesture || !down.isPrimary || down.button !== 0) return;
      const hit = hitAt(down);
      if (!hit) return;
      const { row: anchor, icon } = hit;
      if (
        !icon &&
        (down.shiftKey || down.ctrlKey || down.metaKey || down.altKey)
      ) {
        remember();
        return;
      }
      if (icon) {
        // Do not let focusing the icon collapse an existing text selection.
        down.preventDefault();
        down.stopPropagation();
        host.setPointerCapture(down.pointerId);
      }
      const tracking = new AbortController();
      const options = { capture: true, signal: tracking.signal };
      let moved = false;
      let last: number | undefined;
      function finish() {
        tracking.abort();
        stopGesture = undefined;
        if (icon && host.hasPointerCapture(down.pointerId))
          host.releasePointerCapture(down.pointerId);
      }
      function cancel() {
        finish();
        paint(selected());
      }
      stopGesture = finish;
      function update(e: PointerEvent) {
        const row = hitAt(e)?.row;
        if (
          row !== anchor ||
          Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) >= 4
        )
          moved = true;
        if (moved && row !== last) {
          paint(
            row === undefined
              ? undefined
              : { first: Math.min(anchor, row), last: Math.max(anchor, row) },
          );
          last = row;
        }
        return row;
      }
      window.addEventListener(
        "pointermove",
        (e) => {
          if (e.pointerId === down.pointerId) update(e);
        },
        options,
      );
      window.addEventListener(
        "pointerup",
        (e) => {
          if (e.pointerId !== down.pointerId || e.button !== 0) return;
          const row = update(e);
          finish();
          if (moved) {
            remember(
              row === undefined
                ? undefined
                : { first: Math.min(anchor, row), last: Math.max(anchor, row) },
            );
          } else if (icon) {
            let range = selectionFor(anchor);
            if (selection.active && !range) {
              remember();
              range = { first: anchor, last: anchor };
            }
            open(anchor, range);
          } else {
            remember();
          }
        },
        options,
      );
      window.addEventListener(
        "pointercancel",
        (e) => {
          if (e.pointerId === down.pointerId) cancel();
        },
        options,
      );
      if (icon)
        host.addEventListener(
          "lostpointercapture",
          (e) => {
            if (e.pointerId === down.pointerId) cancel();
          },
          options,
        );
      // Focusing Monaco blurs the previous control; only a window blur cancels.
      window.addEventListener("blur", cancel, { signal: tracking.signal });
      window.addEventListener(
        "keydown",
        (e) => {
          if (e.key === "Escape") cancel();
        },
        options,
      );
    },
    { capture: true, signal: listeners.signal },
  );
  return {
    remember,
    selectionFor,
    dispose() {
      stopGesture?.();
      stopPaint();
      listeners.abort();
    },
  };
}
