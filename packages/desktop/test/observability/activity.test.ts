import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { channels } from "../../src/ipc/channels";
import { desktopLog, loggedInvoke } from "../../src/observability/activity";

it("logs desktop failures and rejected senders without persisting IPC data", async () => {
  const directory = mkdtempSync(join(tmpdir(), "hodges-activity-"));
  onTestFinished(() => {
    rmSync(directory, { recursive: true, force: true });
    vi.restoreAllMocks();
  });
  const stdout = vi.spyOn(console, "info").mockImplementation(() => {});
  const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
  const file = join(directory, "activity.log");
  writeFileSync(`${file}.1`, "previous rotation");
  writeFileSync(file, "x".repeat(1024 * 1024));
  const begin = desktopLog(directory);
  const run = vi.fn(async () => ({ error: "private-repo-and-path" }));
  await expect(
    loggedInvoke(begin, channels.signIn, false, "private-key", run),
  ).rejects.toThrow("Access denied");
  expect(run).not.toHaveBeenCalled();
  await expect(
    loggedInvoke(
      begin,
      channels.summarisePull,
      true,
      { file: "private-path" },
      run,
    ),
  ).resolves.toEqual({ error: "private-repo-and-path" });
  const records = readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(records.map((r) => [r.action, r.outcome])).toEqual([
    ["signIn", "started"],
    ["signIn", "denied"],
    ["reviewFile", "started"],
    ["reviewFile", "failed"],
  ]);
  expect(readFileSync(`${file}.1`, "utf8")).toHaveLength(1024 * 1024);
  expect(
    JSON.stringify([records, stdout.mock.calls, stderr.mock.calls]),
  ).not.toContain("private-");
});
