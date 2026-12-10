import type { InlineComment } from "@workspace/core/contracts";
import type { editor } from "monaco-editor/editor";
import { h, render, type VNode } from "vue";
import type { DiffAnnotation } from "../annotations";
import DiffNote from "../DiffNote.vue";
import type { DiffSide } from "../hunks";

export type CommentZones = Map<HTMLElement, InlineComment[]>;

export function annotateSide(
  pane: editor.ICodeEditor,
  side: DiffSide,
  notes: DiffAnnotation[],
  comments: InlineComment[],
  onNavigate: (id: number) => void,
  commentZones: CommentZones,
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
  const byLine = new Map<number, InlineComment[]>();
  for (const comment of comments) {
    const group = byLine.get(comment.line);
    if (group) group.push(comment);
    else byLine.set(comment.line, [comment]);
  }
  const clearZones = annotationZones(
    pane,
    [
      ...notes.map((note) => ({
        afterLineNumber: localLine(note.endLine),
        content: h(DiffNote, { note, onNavigate }),
      })),
      ...Array.from(byLine, ([line, comments]) => ({
        afterLineNumber: localLine(line),
        comments,
      })),
    ],
    commentZones,
  );
  return () => {
    decorations.clear();
    clearZones();
  };
}

export function annotationZones(
  pane: editor.ICodeEditor,
  items: ({ afterLineNumber: number } & (
    | { content: VNode }
    | { comments: InlineComment[] }
  ))[],
  commentZones: CommentZones,
) {
  const zones = items.map((item) => {
    // View zones reserve space but Monaco hides them from assistive technology.
    // Keep the selectable note next to the editor, outside its input handlers.
    const text = document.createElement("div");
    text.style.position = "absolute";
    pane.getContainerDomNode().append(text);
    // Teleport comments from the review pane so image controls retain its Vue context.
    if ("comments" in item) commentZones.set(text, item.comments);
    else render(item.content, text);
    return {
      id: "",
      text,
      zone: {
        afterLineNumber: item.afterLineNumber,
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
    pane.changeViewZones((accessor) => {
      for (const { id } of zones) accessor.removeZone(id);
    });
    for (const { text } of zones) {
      if (!commentZones.delete(text)) render(null, text);
      text.remove();
    }
  };
}
