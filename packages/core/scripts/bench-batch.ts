import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { type CachedFileReport, reviewBudget } from "../src/contracts/api";
import { measureReview } from "../src/observability/review-metrics";
import { ReviewFormatError } from "../src/review/reports/parse";
import { fixtures, score } from "./batch-fixtures";
import { BatchExperiment, batchLimit } from "./batch-review";

const model = "local-fixture";
const key = "not-a-real-key";
type Fault = "none" | "empty" | "omit" | "wrong-line" | "swap-prose";
type Arm = "file" | "batch";
type Trial = { arm: Arm; fault: Fault; turns: number };
let trial: Trial | undefined;
let failure: unknown;

// Only this loopback HTTP server stands in for a provider. It will not supply
// a finding until it receives the actual, exact patch from the SDK.
const provider = createServer(async (request, response) => {
  try {
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/v1/chat/completions");
    assert.equal(request.headers.authorization, `Bearer ${key}`);
    assert(trial);
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part);
    const body = JSON.parse(Buffer.concat(parts).toString()) as {
      stream: boolean;
      model: string;
      tools?: { function: { name: string } }[];
      messages: { role: string; content: string }[];
    };
    const { arm, fault } = trial;
    assert.equal(body.model, model);
    assert.equal(body.stream, true);
    assert.equal(body.tools?.length ?? 0, 0);
    assert(
      JSON.stringify(body.messages).includes(
        `short review, summary: at most ${reviewBudget("file", "short").summary.max} words`,
      ),
      "Missing short file review budget",
    );
    trial.turns++;
    response.writeHead(200, { "content-type": "text/event-stream" });
    const frame = (delta: object, finish: string | null = null) => {
      response.write(
        `data: ${JSON.stringify({
          id: `chatcmpl-${trial?.turns}`,
          object: "chat.completion.chunk",
          created: 1,
          model,
          choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`,
      );
    };
    {
      const message = body.messages.find(
        (m) =>
          m.role === "user" &&
          typeof m.content === "string" &&
          m.content.includes('"patch"'),
      );
      assert(message, "Missing file evidence");
      const json = message.content
        .split(/\r?\n/u)
        .find(
          (line) => line.startsWith('{"path":') || line.startsWith('[{"path":'),
        );
      assert(json, "Missing serialized evidence");
      const data = JSON.parse(json);
      const files = arm === "batch" ? data : [data];
      assert(
        Array.isArray(files) && files.length > 0 && files.length <= batchLimit,
      );
      const rows = files
        .map((file, i) => {
          const found = fixtures.find((f) => f.change.path === file.path);
          assert(found, "Mock received an unknown path");
          assert.deepEqual(file, {
            path: found.change.path,
            patch: found.change.patch,
            partial: false,
            status: "modified",
            ...(arm === "file"
              ? { context: "diff-only" }
              : { changedRows: [`${i + 1}:-1`, `${i + 1}:+1`] }),
          });
          return {
            path: file.path,
            citedRow: "changedRows" in file ? file.changedRows[1] : undefined,
            report: { ...found.report },
          };
        })
        .reverse();
      const corrected = body.messages
        .at(-1)
        ?.content.includes("corrected JSON");
      if (corrected)
        assert.match(
          JSON.stringify(body.messages.at(-1)?.content),
          /corrected JSON/,
        );
      const boundaryFile = rows.find((r) => r.path === fixtures[0].change.path);
      if (fault === "empty" && !corrected && boundaryFile)
        boundaryFile.report.summary = "";
      if (fault === "omit" && !corrected) rows.pop();
      if (fault === "wrong-line") rows[0].citedRow = rows[1].citedRow;
      if (fault === "swap-prose")
        [rows[0].report, rows[1].report] = [rows[1].report, rows[0].report];
      frame({
        role: "assistant",
        content: JSON.stringify(arm === "batch" ? rows : rows[0].report),
      });
      frame({}, "stop");
    }
    response.end("data: [DONE]\n\n");
  } catch (error) {
    failure ??= error;
    if (!response.headersSent) response.writeHead(400);
    response.end();
  }
});

const stateDirectory = await mkdtemp(join(process.cwd(), ".batch-benchmark-"));
try {
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const address = provider.address();
  assert(address && typeof address !== "string");
  const service = new BatchExperiment(stateDirectory);
  const credentials = {
    mode: "byok",
    provider: "openai",
    model,
    apiKey: key,
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
  } as const;
  const all = fixtures.map((f) => f.change);
  const run = async (arm: Arm, fault: Fault, count: number) => {
    trial = { arm, fault, turns: 0 };
    const changes = all.slice(0, count);
    const reports: CachedFileReport[] = [];
    let counts: Readonly<Record<string, number>> = {};
    let rejected = 0;
    try {
      await measureReview(
        async () => {
          const size = arm === "file" ? 1 : batchLimit;
          for (let i = 0; i < changes.length; i += size) {
            const change = changes[i];
            const signal = AbortSignal.timeout(60_000);
            if (arm === "file") {
              const report = await service.summariseFile(
                credentials,
                change,
                signal,
                model,
                "short",
              );
              reports.push({
                path: change.path,
                fingerprint: change.fingerprint,
                report,
              });
            } else {
              reports.push(
                ...(await service.summariseBatch(
                  credentials,
                  changes.slice(i, i + size),
                  signal,
                  "short",
                )),
              );
            }
          }
        },
        (metrics) => {
          counts = metrics;
        },
      );
    } catch (error) {
      if (failure) throw failure;
      if (!(error instanceof ReviewFormatError) || fault !== "wrong-line")
        throw error;
      rejected++;
    }
    assert.ifError(failure);
    assert.deepEqual(await readdir(stateDirectory), []);
    assert.equal(rejected, Number(fault === "wrong-line"));
    const sessions = counts.sdkSessions;
    const retries = counts.formatRetries ?? 0;
    const quality = score(changes, reports);
    assert.deepEqual(quality, {
      grounded: fault === "swap-prose" || rejected ? 0 : count,
      missing: fault === "swap-prose" || rejected ? count : 0,
      misattributed: fault === "swap-prose" ? count : 0,
    });
    assert.equal(
      sessions,
      Math.ceil(count / (arm === "batch" ? batchLimit : 1)),
    );
    assert.equal(counts.runtimeStarts, sessions);
    assert.equal(counts.sdkSends, sessions + retries);
    assert.equal(
      retries,
      Number(["empty", "omit", "wrong-line"].includes(fault)),
    );
    assert.equal(trial.turns, sessions + retries);
    return {
      arm,
      fault,
      files: count,
      sessions,
      sends: counts.sdkSends,
      agentTurns: counts.agentTurns ?? "not observed",
      sdkDispatches: counts.modelDispatches ?? "not observed",
      providerTurns: trial.turns,
      retries,
      rejected,
      validReports: reports.length,
      ...quality,
      startupMs: Math.round(counts.runtimeStartMs),
      sessionMs: Math.round(counts.sessionCreateMs),
      stopMs: Math.round(counts.runtimeStopMs),
      wallMs: counts.totalMs,
    };
  };
  // Alternate clean arms; no performance threshold in CI. Present the
  // entire median-wall-time sample so its phase times belong to the same run.
  const clean: Record<Arm, Awaited<ReturnType<typeof run>>[]> = {
    file: [],
    batch: [],
  };
  for (const first of ["file", "batch", "file"] as const) {
    const second = first === "file" ? "batch" : "file";
    for (const arm of [first, second] as const)
      clean[arm].push(await run(arm, "none", all.length));
  }
  const rows = Object.values(clean).map(
    (samples) => samples.sort((a, b) => a.wallMs - b.wallMs)[1],
  );
  rows.push(await run("file", "empty", 2));
  rows.push(await run("batch", "empty", 2));
  rows.push(await run("batch", "omit", 2));
  rows.push(await run("batch", "wrong-line", 2));
  rows.push(await run("batch", "swap-prose", 2));
  console.log(
    `Bun ${process.versions.bun} / ${process.platform}-${process.arch}; sequential cold sessions, clean rows show the median-wall-time run of three; fault probes run once. Phase times are summed milliseconds. SDK dispatch events and HTTP requests are counted independently. Scripted findings do not measure live model quality.`,
  );
  console.table(rows);
} finally {
  provider.closeAllConnections();
  provider.close();
  await rm(stateDirectory, { recursive: true, force: true });
}
