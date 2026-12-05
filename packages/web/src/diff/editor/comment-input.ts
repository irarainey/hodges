import type { DiffLineRange } from "@workspace/core/repositories";
import { editor } from "monaco-editor/editor";
import type { useUiZoom } from "../../app/ui-zoom";
import {
  bindCommentDrag,
  type createDiffSelection,
  type SelectedRows,
} from "../comment-drag";
import type { DiffHunk } from "../hunks";
import { type CommentMenuRequest, splitLocation } from "../line-comments";

export function bindPaneComments(
  pane: editor.ICodeEditor,
  side: "before" | "after",
  hunk: DiffHunk,
  selection: ReturnType<typeof createDiffSelection>,
  onMenu: (request: CommentMenuRequest) => void,
  openLine: (location: DiffLineRange) => void,
  zoom: ReturnType<typeof useUiZoom>,
  commentLabel: string,
) {
  const source = hunk[side];
  const marker = pane.createDecorationsCollection();
  let marked = 0;
  function mark(line: number) {
    if (marked === line) return;
    marked = line;
    marker.set(
      line
        ? [
            {
              range: {
                startLineNumber: line,
                endLineNumber: line,
                startColumn: 1,
                endColumn: 1,
              },
              options: {
                glyphMarginClassName: "codicon codicon-comment",
                glyphMarginHoverMessage: {
                  value: commentLabel,
                },
              },
            },
          ]
        : [],
    );
  }
  function lineAt(target: editor.IMouseTarget) {
    if (
      target.type === editor.MouseTargetType.CONTENT_EMPTY &&
      target.detail.isAfterLines
    )
      return 0;
    if (
      target.position &&
      [
        editor.MouseTargetType.CONTENT_TEXT,
        editor.MouseTargetType.CONTENT_EMPTY,
        editor.MouseTargetType.GUTTER_LINE_NUMBERS,
        editor.MouseTargetType.GUTTER_GLYPH_MARGIN,
        editor.MouseTargetType.GUTTER_LINE_DECORATIONS,
      ].includes(target.type) &&
      target.position.lineNumber <= source.count
    )
      return target.position.lineNumber;
    return 0;
  }
  function locationAt(
    row: number,
    rows: SelectedRows | undefined = binding.selectionFor(row),
  ): DiffLineRange | undefined {
    const location = rows
      ? {
          side,
          start: source.start + rows.first - 1,
          end: source.start + rows.last - 1,
        }
      : splitLocation(side, source, row, pane.getSelection());
    if (location)
      binding.remember({
        first: location.start - source.start + 1,
        last: location.end - source.start + 1,
      });
    return location;
  }
  function mouseMenu({ event, target }: editor.IEditorMouseEvent) {
    const location = locationAt(lineAt(target));
    if (!location) return;
    event.preventDefault();
    event.stopPropagation();
    onMenu({
      location,
      x: event.browserEvent.clientX,
      y: event.browserEvent.clientY,
    });
  }
  const paneHost = pane.getContainerDomNode();
  const highlight = pane.createDecorationsCollection();
  let selectedRows: SelectedRows | undefined;
  const binding = bindCommentDrag(
    paneHost,
    selection,
    `${hunk.id}:${side}`,
    (event) => {
      const hitElement = document.elementFromPoint(
        event.clientX,
        event.clientY,
      );
      if (
        !paneHost.contains(hitElement) ||
        hitElement?.closest(".diff-note, .user-comment")
      )
        return;
      const hit = pane.getTargetAtClientPoint(event.clientX, event.clientY);
      const row = hit && lineAt(hit);
      return row && hit
        ? {
            row,
            icon: hit.type === editor.MouseTargetType.GUTTER_GLYPH_MARGIN,
          }
        : undefined;
    },
    (rows) => {
      selectedRows = rows;
      mark(rows?.last ?? 0);
      if (!rows) return highlight.clear();
      highlight.set([
        {
          range: {
            startLineNumber: rows.first,
            startColumn: 1,
            endLineNumber: rows.last,
            endColumn: 1,
          },
          options: { isWholeLine: true, className: "comment-range" },
        },
      ]);
    },
    (row, rows) => {
      const location = locationAt(row, rows);
      if (location) openLine(location);
    },
  );
  return [
    binding,
    pane.onMouseMove(({ target }) =>
      mark(lineAt(target) || selectedRows?.last || 0),
    ),
    pane.onMouseLeave(() => mark(selectedRows?.last ?? 0)),
    pane.onContextMenu(mouseMenu),
    pane.onKeyDown((event) => {
      if (
        !(event.browserEvent.key === "F10" && event.shiftKey) &&
        event.browserEvent.key !== "ContextMenu"
      )
        return;
      const selection = pane.getSelection();
      if (!selection) return;
      const location = locationAt(
        selectedRows?.last ?? selection.startLineNumber,
      );
      if (!location) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = pane.getContainerDomNode().getBoundingClientRect();
      const position = pane.getScrolledVisiblePosition(
        selection.getStartPosition(),
      );
      onMenu({
        location,
        x: rect.left + (position?.left ?? 0) * zoom.factor,
        y: rect.top + ((position?.top ?? 0) + 20) * zoom.factor,
      });
    }),
  ];
}
