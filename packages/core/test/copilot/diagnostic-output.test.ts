import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";

const probeTimeoutMs = 10_000;

it.each([false, true])(
  "contains real SDK output with diagnostics enabled=%s",
  { timeout: probeTimeoutMs + 5_000 },
  (enabled) => {
    const root = mkdtempSync(join(tmpdir(), "hodges-output-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const cli = join(root, "fixture.js");
    writeFileSync(
      cli,
      `
    require("node:fs").writeFileSync(__filename + ".ran", "yes");
    process.stderr.write("Authorization: Bearer private-cli-token\\n");
    process.exitCode = 1;
  `,
    );
    const probe = `
    import { createRequire } from "node:module";
    import { CopilotSession } from "@microsoft/copilot-sdk";
    import { withCopilotRuntime } from "./src/copilot/runtime";
    import { activityLog, diagnosticConsole } from "./src/observability/activity-log";
    const log = activityLog("server", ${enabled ? "diagnosticConsole" : "undefined"});
    // This SDK path normally prints both private identifiers to the console.
    const session = new CopilotSession("private-session");
    session._dispatchEvent({
      type: "mcp.oauth_required", data: { requestId: "private-request" }
    });
    const sdkRequire = createRequire(require.resolve("@microsoft/copilot-sdk"));
    const { ResponseError } = sdkRequire("vscode-jsonrpc/node");
    for (const Session of [CopilotSession, require("@microsoft/copilot-sdk").CopilotSession]) {
      for (const type of ["permission.requested", "external_tool.requested"]) {
        const pending = new Session("private-session");
        pending.permissionHandler = () => ({kind: "user-not-available"});
        pending.toolHandlers.set("fixture", () => "private-result");
        let attempts = 0;
        const reject = async () => {
          attempts++;
          throw new ResponseError(-32603, "private-delivery-error");
        };
        Object.defineProperty(pending, "rpc", {value: {
          permissions: {handlePendingPermissionRequest: reject},
          tools: {handlePendingToolCall: reject}
        }});
        const failed = new Promise(resolve => pending.pendingResponseWaits.add(resolve));
        pending._dispatchEvent({type, data: {
          requestId: "private-request", permissionRequest: {}, toolName: "fixture"
        }});
        if ((await failed).message !== "SDK callback delivery failed" || attempts !== 2)
          process.exitCode = 4;
      }
    }
    try {
      await withCopilotRuntime(
        { activity: log, cliPath: process.env.PROBE_CLI, stateDirectory: process.env.PROBE_ROOT },
        { mode: "github", token: "private-token" }, new AbortController().signal,
        use => use(async () => {}), 4000
      );
      process.exitCode = 2;
    } catch (error) {
      if (String(error).includes("private-")) process.exitCode = 3;
    }
  `;
    const result = spawnSync("bun", ["--eval", probe], {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: { ...process.env, PROBE_CLI: cli, PROBE_ROOT: root },
      encoding: "utf8",
      timeout: probeTimeoutMs,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(`${cli}.ran`, "utf8")).toBe("yes");
    const output = result.stdout + result.stderr;
    expect(output).not.toMatch(/private-|Authorization|CLI subprocess|OAuth/i);
    if (enabled) {
      expect(result.stdout).toContain("start model runtime: started");
      expect(result.stderr).toContain("start model runtime: failed");
    } else expect(output).toBe("");
  },
);
