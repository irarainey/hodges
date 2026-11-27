import { editor, Uri } from "monaco-editor/editor";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import "monaco-editor/features/diffEditor/register";
import "monaco-editor/features/tokenization/register";
import "monaco-editor/features/codicon/register";
import "monaco-editor/basic-languages/monaco.contribution";
import { jsonDefaults } from "monaco-editor/languages/features/json/register";
import type { DiffAnnotation } from "./annotations";
import type { DiffHunk, DiffSide } from "./hunks";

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
    const node = document.createElement("div");
    const text = document.createElement("p");
    const label = document.createElement("strong");
    label.textContent = `${note.location} · ${note.title}`;
    text.className = "diff-note";
    text.append(label, ` ${note.comment}`);
    node.append(text);
    return {
      id: "",
      text,
      zone: {
        afterLineNumber: localLine(note.endLine),
        heightInPx: 44,
        domNode: node,
        suppressMouseDown: true,
      },
    };
  });
  function sizeNotes() {
    const width = pane.getLayoutInfo().contentWidth;
    for (const { text } of zones) text.style.width = `${width}px`;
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
  };
}

export function showHunk(
  host: HTMLElement,
  hunk: DiffHunk,
  oldPath: string,
  newPath: string,
) {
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
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    renderMarginRevertIcon: false,
    renderGutterMenu: false,
    renderOverviewRuler: false,
    folding: false,
    links: false,
    contextmenu: false,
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
      }),
    );
    disposables.push(result);
    return result;
  }
  const observer = new MutationObserver(() => editor.setTheme(theme()));
  let clearNotes: (() => void)[] = [];
  function clearAnnotations() {
    for (const clear of clearNotes) clear();
    clearNotes = [];
  }
  function dispose() {
    clearAnnotations();
    observer.disconnect();
    diff.dispose();
    for (const item of disposables) item.dispose();
  }
  try {
    diff.setModel({
      original: model(hunk.before, "before", oldPath),
      modified: model(hunk.after, "after", newPath),
    });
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
    return {
      hunk,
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
        pane.revealLineInCenter(end);
        host.scrollIntoView({ block: "nearest" });
        pane.focus();
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
