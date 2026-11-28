import type { DiffLineRange } from "@workspace/core/repositories";
import { editor, Uri } from "monaco-editor/editor";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import "monaco-editor/features/diffEditor/register";
import "monaco-editor/features/tokenization/register";
import "monaco-editor/features/codicon/register";
import "monaco-editor/basic-languages/monaco.contribution";
import { jsonDefaults } from "monaco-editor/languages/features/json/register";
import { h, render } from "vue";
import DiffNote from "../components/DiffNote.vue";
import { useUiZoom } from "../stores/ui-zoom";
import type { DiffAnnotation } from "./annotations";
import { bindCommentDrag } from "./comment-drag";
import type { DiffHunk, DiffSide } from "./hunks";
import { type CommentMenuRequest, splitLocation } from "./line-comments";

globalThis.MonacoEnvironment = { getWorker: () => new EditorWorker() };
jsonDefaults.setModeConfiguration({ tokens: true });

function annotateSide(
  pane: editor.ICodeEditor,
  side: DiffSide,
  notes: DiffAnnotation[],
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
    render(h(DiffNote, { note }), text);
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

export function showHunk(
  host: HTMLElement,
  hunk: DiffHunk,
  oldPath: string,
  newPath: string,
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
                      value:
                        "Comment on this line or selection on the PR website",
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
      function mouseMenu({ event, target }: editor.IEditorMouseEvent) {
        const location = splitLocation(
          side,
          source,
          lineAt(target),
          pane.getSelection(),
        );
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
      disposables.push(
        bindCommentDrag(
          paneHost,
          (event, starting) => {
            if (
              !paneHost.contains(
                document.elementFromPoint(event.clientX, event.clientY),
              )
            )
              return;
            const hit = pane.getTargetAtClientPoint(
              event.clientX,
              event.clientY,
            );
            if (
              !hit ||
              (starting &&
                hit.type !== editor.MouseTargetType.GUTTER_GLYPH_MARGIN)
            )
              return;
            return lineAt(hit) || undefined;
          },
          (anchor, row) => {
            if (row === undefined) {
              pane.setPosition({ lineNumber: anchor, column: 1 });
              return;
            }
            const model = pane.getModel();
            if (!model) return;
            const last = Math.max(anchor, row);
            // Include the newline so a selected empty last line is counted, too.
            const end = Math.min(last + 1, model.getLineCount());
            pane.setSelection({
              startLineNumber: Math.min(anchor, row),
              startColumn: 1,
              endLineNumber: end,
              endColumn: end === last ? model.getLineMaxColumn(end) : 1,
            });
          },
          (row) => {
            const location = splitLocation(
              side,
              source,
              row,
              pane.getSelection(),
            );
            if (location) openLine(location);
          },
        ),
        pane.onMouseMove(({ target }) => mark(lineAt(target))),
        pane.onMouseLeave(() => mark(0)),
        pane.onContextMenu(mouseMenu),
        pane.onKeyDown((event) => {
          if (
            !(event.browserEvent.key === "F10" && event.shiftKey) &&
            event.browserEvent.key !== "ContextMenu"
          )
            return;
          const selection = pane.getSelection();
          if (!selection) return;
          const location = splitLocation(
            side,
            source,
            selection.startLineNumber,
            selection,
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
      annotate(notes: DiffAnnotation[]) {
        clearAnnotations();
        for (const side of ["before", "after"] as const) {
          const onSide = notes.filter((note) => note.side === side);
          if (onSide.length)
            clearNotes.push(annotateSide(panes[side], hunk[side], onSide));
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
