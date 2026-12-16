import type { InlineComment } from "@workspace/core/contracts";
import type { ChangedRange } from "@workspace/core/diff-lines";
import type { DiffLineRange } from "@workspace/core/repositories";
import { editor, languages, Uri } from "monaco-editor/editor";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import "monaco-editor/features/diffEditor/register";
import "monaco-editor/features/tokenization/register";
import "monaco-editor/features/codicon/register";
import "monaco-editor/basic-languages/monaco.contribution";
import { createTokenizationSupport } from "monaco-editor/languages/features/json/tokenization";
import { useUiZoom } from "../../app/ui-zoom";
import type { DiffAnnotation } from "../annotations";
import type { createDiffSelection } from "../comment-drag";
import type { DiffHunk, DiffSide } from "../hunks";
import type { CommentMenuRequest } from "../line-comments";
import { bindPaneComments } from "./comment-input";
import { annotateSide, annotationZones, type CommentZones } from "./notes";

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
function editorTheme() {
  return document.documentElement.dataset.theme === "light" ? "vs" : "vs-dark";
}
function observeTheme() {
  const observer = new MutationObserver(() => editor.setTheme(editorTheme()));
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return observer;
}
export function showUnifiedPatch(
  host: HTMLElement,
  patch: string,
  commentZones: CommentZones,
) {
  const view = editor.create(host, {
    value: patch,
    language: "plaintext",
    ariaLabel: "Extended unified diff",
    theme: editorTheme(),
    automaticLayout: true,
    readOnly: true,
    domReadOnly: true,
    minimap: { enabled: false },
    folding: false,
    links: false,
    scrollBeyondLastLine: false,
    stickyScroll: { enabled: false },
  });
  const observer = observeTheme();
  let clear: (() => void) | undefined;
  return {
    annotate(rows: Map<number, InlineComment[]>) {
      clear?.();
      clear = rows.size
        ? annotationZones(
            view,
            Array.from(rows, ([row, comments]) => ({
              afterLineNumber: row + 1,
              comments,
            })),
            commentZones,
          )
        : undefined;
    },
    dispose() {
      clear?.();
      observer.disconnect();
      view.dispose();
    },
  };
}

export function showHunk(
  host: HTMLElement,
  hunk: DiffHunk,
  oldPath: string,
  newPath: string,
  selection: ReturnType<typeof createDiffSelection>,
  commentLabel: string | undefined,
  onMenu: (request: CommentMenuRequest) => void,
  openLine: (location: DiffLineRange) => void,
  commentZones: CommentZones,
) {
  const zoom = useUiZoom();
  const diff = editor.createDiffEditor(host, {
    theme: editorTheme(),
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
    glyphMargin: !!commentLabel,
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
  const observer = observeTheme();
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
    const comparison = diff.createViewModel({
      original: model(hunk.before, "before", oldPath),
      modified: model(hunk.after, "after", newPath),
    });
    viewModel = comparison;
    diff.setModel(comparison);
    const lineNumbers = (side: DiffSide) => (line: number) =>
      line <= side.count ? String(side.start + line - 1) : "";
    diff
      .getOriginalEditor()
      .updateOptions({ lineNumbers: lineNumbers(hunk.before) });
    diff
      .getModifiedEditor()
      .updateOptions({ lineNumbers: lineNumbers(hunk.after) });
    const panes = {
      before: diff.getOriginalEditor(),
      after: diff.getModifiedEditor(),
    };
    if (commentLabel)
      for (const side of ["before", "after"] as const) {
        disposables.push(
          ...bindPaneComments(
            panes[side],
            side,
            hunk,
            selection,
            onMenu,
            openLine,
            zoom,
            commentLabel,
          ),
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
      markSource(range: ChangedRange) {
        const pane = panes[range.side];
        const offset = hunk[range.side].start - 1;
        const start = range.startLine - offset;
        const marker = pane.createDecorationsCollection([
          {
            range: {
              startLineNumber: start,
              startColumn: 1,
              endLineNumber: range.endLine - offset,
              endColumn: 1,
            },
            options: { isWholeLine: true, className: "source-lines" },
          },
        ]);
        return {
          ready: comparison.waitForDiff(),
          top: () => pane.getTopForLineNumber(start, true),
          clear: () => marker.clear(),
        };
      },
      annotate(
        notes: DiffAnnotation[],
        comments: InlineComment[],
        onNavigate: (id: number) => void,
      ) {
        clearAnnotations();
        for (const side of ["before", "after"] as const) {
          const onSide = notes.filter((note) => note.side === side);
          const userComments = comments.filter(
            (c) => c.side === (side === "before" ? "old" : "new"),
          );
          if (onSide.length || userComments.length)
            clearNotes.push(
              annotateSide(
                panes[side],
                hunk[side],
                onSide,
                userComments,
                onNavigate,
                commentZones,
              ),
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
