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
import {
  diagnosticHeader,
  diagnosticPullLabels,
} from "@workspace/core/host-diagnostics";

const maxBytes = 32 * 1024 * 1024;
const maxSessions = 128;
const sessionFile = "hodges.log";
const sessionName = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[A-Za-z0-9]{6}$/;

// The parent belongs to the user. Count only our session files; never evict
// anything from a selected folder, even when it looks like an old Hodges log.
function remainingBytes(parent: string) {
  let bytes = maxBytes;
  let sessions = 0;
  for (const entry of readdirSync(parent, { withFileTypes: true })) {
    if (!entry.isDirectory() || !sessionName.test(entry.name)) continue;
    for (const file of [sessionFile, "main.log", "renderer.log"]) {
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
  const file = openSync(join(folder, sessionFile), "wx", 0o600);
  const pullLabel = diagnosticPullLabels();
  // Only release/runtime facts, never OS user, machine name or installation
  // paths. Defer the header until the first record with saved consent.
  let header = `${diagnosticHeader("desktop")}\n`;
  return {
    write(record: ActivityRecord) {
      const rendererRecord = record.source === "web";
      const line =
        header +
        diagnosticLine(
          record,
          rendererRecord ? "desktop interface" : "desktop",
          pullLabel(record.pullKey),
        );
      const bytes = Buffer.byteLength(line);
      if (bytes > remaining)
        throw new Error("Diagnostic folder limit reached.");
      writeFileSync(file, line);
      header = "";
      remaining -= bytes;
    },
    close() {
      closeSync(file);
    },
  };
}
