import type { DiffLineRange } from "@workspace/core/repositories";
import { editor, languages, Uri } from "monaco-editor/editor";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import "monaco-editor/features/diffEditor/register";
import "monaco-editor/features/tokenization/register";
import "monaco-editor/features/codicon/register";
import "monaco-editor/basic-languages/monaco.contribution";
import { createTokenizationSupport } from "monaco-editor/languages/features/json/tokenization";
import { h, render } from "vue";
import DiffNote from "../components/DiffNote.vue";
import { useUiZoom } from "../stores/ui-zoom";
import type { DiffAnnotation } from "./annotations";
import {
  bindCommentDrag,
  type createDiffSelection,
  type SelectedRows,
} from "./comment-drag";
import type { DiffHunk, DiffSide } from "./hunks";
import { type CommentMenuRequest, splitLocation } from "./line-comments";

globalThis.MonacoEnvironment = { getWorker: () => new EditorWorker() };
// Read-only diffs need JSON colours, not the language service or its worker.
languages.register({
  id: "json",
  extensions: [
    ".json",
    ".bowerrc",
    ".jshintrc",
    ".jscsrc",
    ".eslintrc",
    ".babelrc",
    ".har",
  ],
  aliases: ["JSON", "json"],
  mimetypes: ["application/json"],
});
languages.setTokensProvider("json", createTokenizationSupport(true));

function annotateSide(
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

export function showUnifiedPatch(host: HTMLElement, patch: string) {
  const theme = () =>
    document.documentElement.dataset.theme === "light" ? "vs" : "vs-dark";
  const view = editor.create(host, {
    value: patch,
    language: "plaintext",
    ariaLabel: "Extended unified diff",
    theme: theme(),
    automaticLayout: true,
    readOnly: true,
    domReadOnly: true,
    minimap: { enabled: false },
    folding: false,
    links: false,
    scrollBeyondLastLine: false,
    stickyScroll: { enabled: false },
  });
  const observer = new MutationObserver(() => editor.setTheme(theme()));
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => {
    observer.disconnect();
    view.dispose();
  };
}

export function showHunk(
  host: HTMLElement,
  hunk: DiffHunk,
  oldPath: string,
  newPath: string,
  selection: ReturnType<typeof createDiffSelection>,
  onMenu: (request: CommentMenuRequest) => void,
  openLine: (location: DiffLineRange) => void,
) {
  const zoom = useUiZoom();
  const theme = () =>
    document.documentElement.dataset.theme === "light" ? "vs" : "vs-dark";
  const diff = editor.createDiffEditor(host, {
    theme: theme(),
    automaticLayout: true,
    renderSideBySide: true,
    enableSplitViewResizing: false,
    useInlineViewWhenSpaceIsLimited: false,
    readOnly: true,
    originalEditable: false,
    domReadOnly: true,
    originalAriaLabel: `Before: ${oldPath}`,
    modifiedAriaLabel: `After: ${newPath}`,
    ignoreTrimWhitespace: false,
    fontSize: editor.EditorOptions.fontSize.defaultValue - 1,
    lineHeight: 20,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    renderMarginRevertIcon: false,
    renderGutterMenu: false,
    renderOverviewRuler: false,
    folding: false,
    links: false,
    contextmenu: false,
    glyphMargin: true,
    stickyScroll: { enabled: false },
    lineDecorationsWidth: 8,
    lineNumbersMinChars: 3,
    scrollbar: { alwaysConsumeMouseWheel: false },
  });
  const disposables: { dispose(): void }[] = [];
  function model(side: DiffSide, name: string, path: string) {
    const result = editor.createModel(
      side.text,
      undefined,
      Uri.from({
        scheme: "inmemory",
        authority: name,
        path: `/${path.replace(/^\/+/, "")}`,
        query: `block=${hunk.id}`,
      }),
    );
    disposables.push(result);
    return result;
  }
  const observer = new MutationObserver(() => editor.setTheme(theme()));
  let viewModel: editor.IDiffEditorViewModel | undefined;
  let frame = 0;
  let clearNotes: (() => void)[] = [];
  function clearAnnotations() {
    for (const clear of clearNotes) clear();
    clearNotes = [];
  }
  function dispose() {
    clearAnnotations();
    observer.disconnect();
    diff.dispose();
    viewModel?.dispose();
    cancelAnimationFrame(frame);
    for (const item of disposables) item.dispose();
  }
  try {
    viewModel = diff.createViewModel({
      original: model(hunk.before, "before", oldPath),
      modified: model(hunk.after, "after", newPath),
    });
    diff.setModel(viewModel);
    const lineNumbers = (side: DiffSide) => (line: number) =>
      line <= side.count ? String(side.start + line - 1) : "";
    diff
      .getOriginalEditor()
      .updateOptions({ lineNumbers: lineNumbers(hunk.before) });
    diff
      .getModifiedEditor()
      .updateOptions({ lineNumbers: lineNumbers(hunk.after) });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    const panes = {
      before: diff.getOriginalEditor(),
      after: diff.getModifiedEditor(),
    };
    for (const side of ["before", "after"] as const) {
      const pane = panes[side],
        source = hunk[side];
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
                      value: "Comment on PR (opens in browser)",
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
            hitElement?.closest(".diff-note")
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
      disposables.push(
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
      );
    }
    function fitContent() {
      frame = 0;
      host.style.height = `${Math.max(panes.before.getContentHeight(), panes.after.getContentHeight())}px`;
    }
    function scheduleFit({
      contentHeightChanged,
    }: editor.IContentSizeChangedEvent) {
      if (contentHeightChanged && !frame)
        frame = requestAnimationFrame(fitContent);
    }
    disposables.push(
      panes.before.onDidContentSizeChange(scheduleFit),
      panes.after.onDidContentSizeChange(scheduleFit),
    );
    fitContent();
    return {
      dispose,
      annotate(notes: DiffAnnotation[], onNavigate: (id: number) => void) {
        clearAnnotations();
        for (const side of ["before", "after"] as const) {
          const onSide = notes.filter((note) => note.side === side);
          if (onSide.length)
            clearNotes.push(
              annotateSide(panes[side], hunk[side], onSide, onNavigate),
            );
        }
      },
      reveal(note: DiffAnnotation) {
        const pane = panes[note.side];
        const offset = hunk[note.side].start - 1;
        const end = note.endLine - offset;
        pane.setSelection({
          startLineNumber: note.startLine - offset,
          startColumn: 1,
          endLineNumber: end,
          endColumn: pane.getModel()?.getLineMaxColumn(end) ?? 1,
        });
        // Paint the zone at the full block size before scrolling the outer review pane.
        diff.layout();
        pane.render(true);
        const element = host.querySelector<HTMLElement>(
          `[data-note="${note.id}"]`,
        );
        element?.focus({ preventScroll: true });
        // Scrolling Monaco's internal layers moves the zone only until its next paint.
        const viewport = host.closest<HTMLElement>(".detail-pane");
        if (viewport && element) {
          const bounds = element.getBoundingClientRect();
          viewport.scrollTop +=
            (bounds.top -
              viewport.getBoundingClientRect().top +
              bounds.height / 2) /
              zoom.factor -
            viewport.clientHeight / 2;
        } else element?.scrollIntoView({ block: "center" });
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
