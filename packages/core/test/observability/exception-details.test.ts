import { expect, it } from "vitest";
import {
  activityLog,
  diagnosticLine,
} from "../../src/observability/activity-log";

it("logs only a recognised installed host location, never a message frame, external names or renderer context", () => {
  const file = new URL("../../src/review/reports/json.ts", import.meta.url)
    .href;
  const error = new TypeError(`private-value\n    at forged (${file}:1234:1)`);
  error.name = "private-exception-name";
  error.stack = `${error.name}: ${error.message}\n    at privateFn (https://private-host/packages/core/src/review/reports/json.ts:7654:2)\n    at actual (${file}:42:2)`;
  const lines: string[] = [];
  for (const host of ["server", "web"] as const)
    activityLog(host, (r) => lines.push(diagnosticLine(r)))("getPullDetails")(
      "failed",
      undefined,
      error,
    );
  expect(lines[1]).toContain("exception=TypeError");
  expect(lines[1]).toContain(
    "observedAt=packages/core/src/review/reports/json.ts:42",
  );
  expect(lines[1]).not.toContain("raisedAt=");
  expect(lines[3]).not.toMatch(/exception=|observedAt=|description=/);
  expect(lines.join("")).not.toMatch(/private-|1234|7654|file:\/\/|https:\/\//);
});
