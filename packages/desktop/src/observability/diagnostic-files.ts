import {
  closeSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import {
  type ActivityRecord,
  diagnosticLine,
} from "@workspace/core/activity-log";
import manifest from "../../package.json";

const maxBytes = 32 * 1024 * 1024;
const maxSessions = 128;
const sessionName = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[A-Za-z0-9]{6}$/;

// The parent belongs to the user. Count only our session files; never evict
// anything from a selected folder, even when it looks like an old Hodges log.
function remainingBytes(parent: string) {
  let bytes = maxBytes;
  let sessions = 0;
  for (const entry of readdirSync(parent, { withFileTypes: true })) {
    if (!entry.isDirectory() || !sessionName.test(entry.name)) continue;
    for (const file of ["main.log", "renderer.log"]) {
      const stat = lstatSync(join(parent, entry.name, file), {
        throwIfNoEntry: false,
      });
      if (stat?.isFile()) bytes -= stat.size;
    }
    if (++sessions >= maxSessions || bytes <= 0)
      throw new Error("Diagnostic folder limit reached.");
  }
  return bytes;
}

export function openDiagnosticFiles(parent: string) {
  if (!isAbsolute(parent))
    throw new Error("Choose an absolute diagnostic folder.");
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  let remaining = remainingBytes(parent);
  const folder = mkdtempSync(
    join(parent, `${new Date().toISOString().replace(/[:.]/g, "-")}-`),
  );
  const main = openSync(join(folder, "main.log"), "wx", 0o600);
  let renderer: number;
  try {
    renderer = openSync(join(folder, "renderer.log"), "wx", 0o600);
  } catch (error) {
    closeSync(main);
    throw error;
  }
  // Only release/runtime facts, never OS user, machine name or installation
  // paths. Defer the header until a host record is written with saved consent.
  let header = `# Hodges ${manifest.version} | ${process.platform} ${process.arch} | Copilot SDK ${manifest.dependencies["@github/copilot-sdk"]}${process.versions.electron ? ` | Electron ${process.versions.electron}` : ""}\n`;
  return {
    write(record: ActivityRecord) {
      const rendererRecord = record.source === "web";
      const line = (rendererRecord ? "" : header) + diagnosticLine(record);
      const bytes = Buffer.byteLength(line);
      if (bytes > remaining)
        throw new Error("Diagnostic folder limit reached.");
      writeFileSync(rendererRecord ? renderer : main, line);
      if (!rendererRecord) header = "";
      remaining -= bytes;
    },
    close() {
      try {
        closeSync(main);
      } finally {
        closeSync(renderer);
      }
    },
  };
}
