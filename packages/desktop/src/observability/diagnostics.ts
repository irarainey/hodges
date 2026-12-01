import { isAbsolute } from "node:path";
import {
  type ActivityRecord,
  type activityLog,
  isRendererRecord,
} from "@workspace/core/activity-log";
import type { DiagnosticSettings } from "@workspace/core/contracts";
import type { CacheScope } from "@workspace/core/sqlite-store";
import { openDiagnosticFiles } from "./diagnostic-files";

export function desktopDiagnostics(
  store: CacheScope,
  defaultFolder: string,
  log: ReturnType<typeof activityLog>,
) {
  const saved = store.get<DiagnosticSettings>("", "diagnostics", "");
  let settings: DiagnosticSettings = {
    enabled: false,
    directory: defaultFolder,
  };
  let files: ReturnType<typeof openDiagnosticFiles> | undefined;
  let picked: string | null = null;
  function close() {
    log.setSink();
    files?.close();
    files = undefined;
  }
  function write(record: ActivityRecord) {
    try {
      files?.write(record);
    } catch {
      close();
      settings = { ...settings, unavailable: true };
    }
  }
  if (
    saved &&
    typeof saved.enabled === "boolean" &&
    typeof saved.directory === "string" &&
    isAbsolute(saved.directory)
  ) {
    settings = { enabled: saved.enabled, directory: saved.directory };
    if (settings.enabled) {
      try {
        files = openDiagnosticFiles(settings.directory);
        log.setSink(write);
      } catch {
        settings.unavailable = true;
      }
    }
  }
  return {
    settings: () => ({ ...settings }),
    async choose(picker: () => Promise<string | null>) {
      const selection = await picker();
      if (selection !== null) picked = selection;
      return selection;
    },
    update(input: unknown) {
      if (
        !input ||
        typeof input !== "object" ||
        !("enabled" in input) ||
        typeof input.enabled !== "boolean" ||
        !("directory" in input) ||
        typeof input.directory !== "string" ||
        (input.directory !== settings.directory && input.directory !== picked)
      )
        throw new Error("Choose the log folder using Browse.");
      const { enabled, directory } = input;
      if (
        enabled === settings.enabled &&
        directory === settings.directory &&
        !settings.unavailable
      )
        return { ...settings };
      const next = enabled ? openDiagnosticFiles(directory) : undefined;
      try {
        store.set(
          "",
          "diagnostics",
          "",
          { enabled, directory },
          Number.MAX_SAFE_INTEGER,
        );
      } catch (error) {
        next?.close();
        throw error;
      }
      close();
      settings = { enabled, directory };
      files = next;
      if (next) {
        log.setSink(write);
        log("updateDiagnostics")("completed");
      }
      picked = null;
      return { ...settings };
    },
    renderer(input: unknown) {
      if (files && isRendererRecord(input)) write(input);
    },
    close,
  };
}
