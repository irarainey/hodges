import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it.each([false, true])(
  "contains adapter failures on the wire and in process output, enabled=%s",
  (enabled) => {
    const fixture = fileURLToPath(
      new URL("../fixtures/diagnostic-process.ts", import.meta.url),
    );
    const result = spawnSync("bun", [fixture], {
      env: { ...process.env, PROBE_LOGGING: enabled ? "on" : "off" },
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    const output = result.stdout + result.stderr;
    expect(output).not.toMatch(
      /private-|Bearer|serveStatic|unrecognized request: completed/,
    );
    if (enabled) {
      expect(result.stdout).toContain("unrecognized request: started");
      expect(
        result.stdout.match(/check account status: completed/g),
      ).toHaveLength(1);
      expect(result.stderr.match(/unrecognized request: failed/g)).toHaveLength(
        2,
      );
    } else expect(output).toBe("");
  },
);
