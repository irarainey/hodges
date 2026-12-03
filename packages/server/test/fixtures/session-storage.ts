import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, onTestFinished, vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { createApp } from "../../src/app/app";
import { Sessions } from "../../src/sessions/sessions";
import { origin } from "./repository";

// Each Windows storage open checks both the directory and key in separate PowerShell processes.
export const storageTestConfig =
  process.platform === "win32" ? { testTimeout: 30_000 } : {};

export function windowsTool(name: string) {
  const windows = process.env.SystemRoot;
  if (!windows) throw new Error("Missing Windows system directory.");
  return join(windows, "System32", name);
}

export function privateTestRoot() {
  const root = mkdtempSync(join(tmpdir(), "hodges-server-test-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  if (process.platform === "win32") {
    // The runner's temp directory may grant access to users other than the test account.
    const identity = execFileSync(windowsTool("whoami.exe"), [
      "/user",
      "/fo",
      "csv",
      "/nh",
    ]).toString();
    const sid = /"(S-1-[\d-]+)"$/.exec(identity.trim())?.[1];
    if (!sid) throw new Error("Could not determine the Windows test user SID.");
    execFileSync(windowsTool("icacls.exe"), [
      root,
      "/inheritance:r",
      "/grant:r",
      `*${sid}:(OI)(CI)F`,
    ]);
  }
  return root;
}

export function fixture(byokUrls: string[] = [], chat = false) {
  const directory = join(privateTestRoot(), "hosted");
  const report = {
    summary: "Changes a label.\n\nOnly its wording changes.",
    level: "ok" as const,
    scores: fixtureScores(0),
  };
  const engine = {
    ...(chat && {
      answerReview: vi.fn(async () => "Only its wording changed."),
    }),
    listReviewModels: vi.fn(),
    testConnection: vi.fn(),
    summarisePull: vi.fn().mockResolvedValue(report),
    summariseFile: vi.fn().mockResolvedValue({ ...report, findings: [] }),
  };
  const sessions = Sessions.open(directory);
  const f = {
    sessions,
    api: createApp(engine, { origin, byokUrls }, sessions),
    restart(urls = byokUrls) {
      this.sessions.close();
      this.sessions = Sessions.open(directory);
      byokUrls = urls;
      this.api = createApp(engine, { origin, byokUrls }, this.sessions);
    },
    database: join(directory, "hodges.sqlite"),
    engine,
    report,
  };
  onTestFinished(() => f.sessions.close());
  return f;
}

export function expectNoPrivateRows(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    expect(db.prepare("SELECT count(*) AS n FROM cache").get()?.n).toBe(0);
  } finally {
    db.close();
  }
}
