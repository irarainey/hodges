export interface SelectedRows {
  first: number;
  last: number;
}

/** Row selection is inclusive and independent of the editor's text caret. */
export function bindCommentDrag(
  host: HTMLElement,
  hitAt: (event: PointerEvent) => { row: number; icon: boolean } | undefined,
  paint: (rows?: SelectedRows) => void,
  open: (row: number, rows?: SelectedRows) => void,
) {
  const listeners = new AbortController();
  let selected: SelectedRows | undefined;
  let selectionListeners: AbortController | undefined;
  let stopGesture: (() => void) | undefined;

  function remember(rows?: SelectedRows) {
    selectionListeners?.abort();
    selected = rows;
    paint(rows);
    if (!rows) return;
    selectionListeners = new AbortController();
    const options = { capture: true, signal: selectionListeners.signal };
    window.addEventListener(
      "pointerdown",
      (e) => {
        if (e.isPrimary && e.button === 0 && !hitAt(e)) remember();
      },
      options,
    );
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape" || /^(Arrow|Home|End|Page)/.test(e.key))
          remember();
      },
      options,
    );
  }
  function selectionFor(row: number) {
    return selected && row >= selected.first && row <= selected.last
      ? selected
      : undefined;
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
        paint(selected);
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
            if (selected && !range) {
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
    selectionFor,
    dispose() {
      stopGesture?.();
      selectionListeners?.abort();
      listeners.abort();
    },
  };
}
