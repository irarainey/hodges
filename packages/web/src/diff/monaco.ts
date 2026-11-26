import { editor, Uri } from "monaco-editor/editor";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import "monaco-editor/features/diffEditor/register";
import "monaco-editor/features/tokenization/register";
import "monaco-editor/features/codicon/register";
import "monaco-editor/basic-languages/monaco.contribution";
import { jsonDefaults } from "monaco-editor/languages/features/json/register";
import type { DiffHunk, DiffSide } from "./hunks";

globalThis.MonacoEnvironment = { getWorker: () => new EditorWorker() };
jsonDefaults.setModeConfiguration({ tokens: true });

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
  function dispose() {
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
    return dispose;
  } catch (error) {
    dispose();
    throw error;
  }
}
