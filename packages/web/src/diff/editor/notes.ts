import type { editor } from "monaco-editor/editor";
import { h, render } from "vue";
import type { DiffAnnotation } from "../annotations";
import DiffNote from "../DiffNote.vue";
import type { DiffSide } from "../hunks";

export function annotateSide(
  pane: editor.ICodeEditor,
  side: DiffSide,
  notes: DiffAnnotation[],
  onNavigate: (id: number) => void,
) {
  const localLine = (source: number) => source - side.start + 1;
  const decorations = pane.createDecorationsCollection(
    notes.map((note) => ({
      range: {
        startLineNumber: localLine(note.startLine),
        endLineNumber: localLine(note.endLine),
        startColumn: 1,
        endColumn: 1,
      },
      options: {
        isWholeLine: true,
        linesDecorationsClassName: "annotated-gutter",
        className: "annotated-line",
      },
    })),
  );
  const zones = notes.map((note) => {
    // View zones reserve space but Monaco hides them from assistive technology.
    // Keep the selectable note next to the editor, outside its input handlers.
    const text = document.createElement("div");
    text.style.position = "absolute";
    render(h(DiffNote, { note, onNavigate }), text);
    pane.getContainerDomNode().append(text);
    return {
      id: "",
      text,
      zone: {
        afterLineNumber: localLine(note.endLine),
        heightInPx: 44,
        domNode: document.createElement("div"),
        onDomNodeTop(top: number) {
          text.style.top = `${top}px`;
        },
      },
    };
  });
  function sizeNotes() {
    const { contentLeft, contentWidth } = pane.getLayoutInfo();
    for (const { text } of zones) {
      text.style.left = `${contentLeft}px`;
      text.style.width = `${contentWidth}px`;
    }
  }
  sizeNotes();
  const layout = pane.onDidLayoutChange(sizeNotes);
  pane.changeViewZones((accessor) => {
    for (const item of zones) item.id = accessor.addZone(item.zone);
  });
  // Monaco needs an explicit zone height; keep wrapped notes legible on resize/zoom.
  const observer = new ResizeObserver(() => {
    pane.changeViewZones((accessor) => {
      for (const { id, zone, text } of zones) {
        const height = text.offsetHeight;
        if (height && height !== zone.heightInPx) {
          zone.heightInPx = height;
          accessor.layoutZone(id);
        }
      }
    });
  });
  for (const { text } of zones) observer.observe(text);
  return () => {
    observer.disconnect();
    layout.dispose();
    decorations.clear();
    pane.changeViewZones((accessor) => {
      for (const { id } of zones) accessor.removeZone(id);
    });
    for (const { text } of zones) {
      render(null, text);
      text.remove();
    }
  };
}
