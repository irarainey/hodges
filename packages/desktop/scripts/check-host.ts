import { resolve, sep } from "node:path";
import ts from "typescript";

// Hutch projects a TypeScript source SDK, not a declaration package. Check our
// callers against the real API without applying Hodges lint/type rules to the SDK.
const config = ts.getParsedCommandLineOfConfigFile(
  "tsconfig.json",
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic(error) {
      throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
    },
  },
);
if (!config) throw new Error("Cannot load desktop tsconfig.json");
const program = ts.createProgram(config.fileNames, config.options);
const devkit = resolve(".hutch", "devkit") + sep;
const diagnostics = [
  ...config.errors,
  ...ts.getPreEmitDiagnostics(program),
].filter(
  (error) => !error.file || !resolve(error.file.fileName).startsWith(devkit),
);
if (diagnostics.length) {
  console.error(
    ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCanonicalFileName: (file) => file,
      getCurrentDirectory: ts.sys.getCurrentDirectory,
      getNewLine: () => ts.sys.newLine,
    }),
  );
  process.exitCode = 1;
}
