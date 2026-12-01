import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import {
  type ActivityRecord,
  diagnosticLine,
} from "@workspace/core/activity-log";

export function openDiagnosticFiles(parent: string) {
  if (!isAbsolute(parent))
    throw new Error("Choose an absolute diagnostic folder.");
  mkdirSync(parent, { recursive: true, mode: 0o700 });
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
  return {
    write(record: ActivityRecord) {
      writeFileSync(
        record.source === "web" ? renderer : main,
        diagnosticLine(record),
      );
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
