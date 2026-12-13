import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { appName, reviewBudget } from "../src/contracts/api";
import { CopilotService } from "../src/copilot/service";
import {
  type ActivityRecord,
  activityLog,
} from "../src/observability/activity-log";
import { measureReview } from "../src/observability/review-metrics";

assert(process.versions.bun, "Run this runtime compatibility probe with Bun.");
const model = "smoke-model";
const reviewModel = "gateway/smoke-review-model";
const guidance = {
  general: "Explain the reader's upgrade path.",
  repository: "Focus on fixture compatibility.",
};
const fileBudget = reviewBudget("file", "medium");
const coverage = {
  listed: 8,
  reviewed: 8,
  partialDiffs: 0,
  listTruncated: false,
};
const pullBudget = reviewBudget("whole PR", "short", {
  coverage,
  reviewedChangedLines: 16,
});
const chunks: string[] = [];
const scores = {
  clarity: { score: 0, reason: "The greeting now identifies the guide." },
  completeness: { score: 0, reason: "No steps are removed." },
  safety: { score: 0, reason: "The greeting asks for no action." },
} as const;
const report = {
  summary:
    "### The review guide has a new name\n- The README and chapter links point to the renamed guide.\n### The greeting identifies the guide\n- The example now welcomes readers to the guide.",
  scores,
};
const fileReport = {
  summary: "The example greeting in `review-guide.md` now welcomes readers.",
  scores,
  findings: [],
};
let calls = 0;
let providerFailure: unknown;

function frame(
  response: ServerResponse,
  delta: object,
  finish: string | null = null,
) {
  response.write(
    `data: ${JSON.stringify({
      id: `chatcmpl-smoke-${calls}`,
      object: "chat.completion.chunk",
      created: 1,
      model: calls <= 2 ? model : reviewModel,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`,
  );
}

function complete(response: ServerResponse, result: object) {
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(
    JSON.stringify({
      id: `chatcmpl-smoke-${calls}`,
      object: "chat.completion",
      created: 1,
      model: reviewModel,
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: JSON.stringify(result) },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 17, completion_tokens: 10, total_tokens: 27 },
    }),
  );
}

// Only the provider is simulated. The service, SDK, spawned platform CLI,
// JSON-RPC, tool dispatch, and assistant delta events are all real.
const provider = createServer(async (request, response) => {
  try {
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/v1/chat/completions");
    if (calls >= 2)
      assert.equal(request.headers.authorization, "Bearer smoke-only");
    else assert.notEqual(request.headers.authorization, "Bearer smoke-only");
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part);
    const body = JSON.parse(Buffer.concat(parts).toString()) as {
      model: string;
      stream: boolean;
      response_format?: { type: string; json_schema?: { strict: boolean } };
      max_tokens?: number;
      max_completion_tokens?: number;
      tools?: { function: { name: string } }[];
      messages: { role: string; content: unknown }[];
    };
    assert.equal(body.model, calls < 2 ? model : reviewModel);
    const names = body.tools?.map((tool) => tool.function.name);
    calls++;
    const streaming = calls <= 2 || calls === 9;
    assert.equal(Boolean(body.stream), streaming);
    if (calls === 8 || calls === 10) {
      assert.equal(body.response_format?.type, "json_schema");
      assert.equal(body.response_format?.json_schema?.strict, true);
    } else assert.equal(body.response_format, undefined);
    assert.deepEqual(names ?? [], calls <= 2 ? ["get_pr_diff"] : []);
    for (const preference of Object.values(guidance)) {
      assert.equal(
        body.messages.some(
          (m) =>
            m.role === "user" && JSON.stringify(m.content).includes(preference),
        ),
        calls > 2,
      );
      assert(
        !body.messages.some(
          (m) =>
            m.role === "system" &&
            JSON.stringify(m.content).includes(preference),
        ),
      );
    }
    if (streaming)
      response.writeHead(200, { "Content-Type": "text/event-stream" });
    if (calls === 1) {
      frame(response, {
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: "mock-call",
            type: "function",
            function: { name: "get_pr_diff", arguments: "{}" },
          },
        ],
      });
      frame(response, {}, "tool_calls");
    } else if (calls === 2) {
      assert(
        body.messages.some(
          (m) =>
            m.role === "tool" &&
            JSON.stringify(m.content).includes("+Hello, reviewer!"),
        ),
        "SDK did not deliver the mock diff",
      );
      frame(response, { role: "assistant", content: "Connection " });
      await delay(120);
      frame(response, { content: "verified." });
      frame(response, {}, "stop");
    } else if (calls === 3) {
      assert.equal(
        body.max_completion_tokens ?? body.max_tokens,
        pullBudget.maxOutputTokens,
      );
      assert.match(
        JSON.stringify(body.messages),
        new RegExp(
          `short review, summary: at most ${pullBudget.summary.max} words`,
          "i",
        ),
      );
      const evidence = JSON.stringify(
        body.messages.filter((m) => m.role === "user"),
      );
      assert.match(evidence, /Links follow the relocated guide/);
      assert.match(evidence, /README\.md/);
      assert.match(evidence, /\+Welcome to the guide/);
      assert.match(evidence, /example greeting/);
      complete(response, {
        ...report,
        changeCount: 2,
        outcomeRefs: [[0], [1, 2, 3, 4, 5, 6, 7], [0], [0]],
      });
    } else if (calls === 4) {
      assert.equal(
        body.max_completion_tokens ?? body.max_tokens,
        fileBudget.maxOutputTokens,
      );
      assert.match(
        JSON.stringify(body.messages),
        new RegExp(
          `medium review, summary: at most ${fileBudget.summary.max} words`,
          "i",
        ),
      );
      const evidence = JSON.stringify(
        body.messages.filter((m) => m.role === "user"),
      );
      assert.match(evidence, /\+Welcome to the guide/);
      assert.match(evidence, /review-guide\.md/);
      assert.doesNotMatch(
        evidence,
        /Move the review guide|smoke-only|fingerprint/,
      );
      complete(response, {
        ...fileReport,
        summary: "# Unsupported review heading",
      });
    } else if (calls === 5) {
      const correction = JSON.stringify(body.messages.at(-1)?.content);
      assert.match(correction, /\bparagraphs\b/i);
      assert.match(
        correction,
        new RegExp(`\\b${fileBudget.summary.max} words\\b`),
      );
      complete(response, {
        ...fileReport,
        scores: 0,
      });
    } else if (calls === 6) {
      assert.match(
        JSON.stringify(body.messages.at(-1)?.content),
        /\+return false;/,
      );
      complete(response, {
        summary:
          "Disables saving for every draft.\n\nThe check now returns false without reading the draft's validity.",
        scores: {
          security: 0,
          maintainability: 0,
          performance: 0,
          correctness: 3,
        },
        findings: [
          {
            area: "correctness",
            kind: "failure",
            line: "+27",
            comment: "Even a valid draft cannot be saved.",
          },
        ],
      });
    } else if (calls === 7) {
      assert.match(JSON.stringify(body.messages), /Consumer compatibility/);
      assert.match(
        JSON.stringify(body.messages.at(-1)?.content),
        /deploy\.yaml/,
      );
      complete(response, {
        summary:
          "Jobs have longer to finish.\n\nThe timeout increases from thirty seconds to a minute before an unfinished job is stopped.",
        scores: 0,
        findings: [],
      });
    } else if (calls === 8) {
      assert.match(
        JSON.stringify(body.messages.at(-1)?.content),
        /chapter\.md/,
      );
      complete(response, {
        outcomes: [
          { summary: "Readers reach the renamed guide.", inputs: [1, 0] },
        ],
      });
    } else if (calls === 9) {
      assert.match(JSON.stringify(body.messages), /IN_SCOPE/);
      frame(response, {
        role: "assistant",
        content: "IN_SCOPE\nThe guide was renamed. ",
      });
      await delay(150);
      frame(response, { content: "The link follows its new name." });
      frame(response, {}, "stop");
    } else if (calls === 10) {
      response.writeHead(400, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          error: {
            type: "invalid_request_error",
            param: "response_format",
            code: "unsupported_value",
            message: "This model does not support json_schema.",
          },
        }),
      );
    } else {
      assert.equal(calls, 11);
      complete(response, {
        outcomes: [
          { summary: "The link follows the renamed guide.", inputs: [0] },
        ],
      });
    }
    if (streaming) response.end("data: [DONE]\n\n");
  } catch (error) {
    providerFailure ??= error;
    if (!response.headersSent) response.writeHead(400);
    response.end();
  }
});

const stateDirectory = await mkdtemp(join(process.cwd(), `.${appName}-smoke-`));
try {
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const address = provider.address();
  assert(address && typeof address !== "string");
  try {
    const recorded: ActivityRecord[] = [];
    const service = new CopilotService({
      stateDirectory,
      loopbackOnly: true,
      activity: activityLog("server", (event) => recorded.push(event)),
    });
    const localConnection = {
      mode: "byok",
      provider: "openai",
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      model,
    } as const;
    await service.testConnection(
      localConnection,
      (text) => chunks.push(text),
      AbortSignal.timeout(60_000),
    );
    const credentials = { ...localConnection, apiKey: "smoke-only" };
    const lifetime = AbortSignal.timeout(60_000);
    await measureReview(
      () =>
        service.withPullReview(credentials, lifetime, async (assessments) => {
          assert.deepEqual(
            await assessments.summarisePull(
              credentials,
              {
                checkedContext: "Links follow the relocated guide.",
                changes: [
                  {
                    path: "review-guide.md",
                    status: "renamed",
                    patch: "-Hello\n+Welcome to the guide",
                    partial: false,
                    review: fileReport,
                  },
                  ...Array.from({ length: 7 }, (_, index) => ({
                    path: index ? `chapter-${index}.md` : "README.md",
                    status: "modified",
                    patch: "-[Guide](guide.md)\n+[Guide](review-guide.md)",
                    partial: false,
                    review: {
                      ...fileReport,
                      summary:
                        "Points readers to the renamed guide.\n\nThe link now uses the guide's new filename.",
                    },
                  })),
                ],
                scope: "whole PR",
                reviewedChangedLines: 16,
                highestFileScore: 0,
                profile: "document",
                partial: false,
                coverage,
              },
              lifetime,
              reviewModel,
              "short",
              guidance,
            ),
            {
              ...report,
              summary: `There are two main changes implemented in this PR.\n\n${report.summary}`,
              changeCount: 2,
              level: "ok",
              model: reviewModel,
            },
          );
          const clean = await assessments.summariseFile(
            credentials,
            {
              kind: "patch",
              path: "review-guide.md",
              status: "modified",
              fingerprint: "synthetic",
              partial: false,
              patch: "@@ -1 +1 @@\n-Hello\n+Welcome to the guide",
            },
            lifetime,
            reviewModel,
            "medium",
            guidance,
          );
          assert.equal(clean.model, reviewModel);
          assert.equal(clean.level, "ok");
          assert.equal(clean.summary, fileReport.summary);
          assert.deepEqual(clean.findings, []);
          assert(!("rationale" in clean));
          assert.deepEqual(
            Object.keys(clean.scores).sort(),
            Object.keys(scores).sort(),
          );
          assert(Object.values(clean.scores).every(({ score }) => score === 0));
          const risky = await assessments.summariseFile(
            credentials,
            {
              kind: "patch",
              path: "can-save-draft.ts",
              status: "modified",
              fingerprint: "synthetic",
              partial: false,
              patch: "@@ -27 +27 @@\n-return draft.valid;\n+return false;",
            },
            lifetime,
            reviewModel,
            "medium",
            guidance,
          );
          assert.equal(risky.level, "risky");
          assert.deepEqual(risky.findings, [
            {
              area: "correctness",
              kind: "failure",
              side: "after",
              startLine: 27,
              endLine: 27,
              comment: "Even a valid draft cannot be saved.",
            },
          ]);
          const settings = await assessments.summariseFile(
            credentials,
            {
              kind: "patch",
              path: "deploy.yaml",
              status: "modified",
              fingerprint: "synthetic",
              partial: false,
              patch: "@@ -1 +1 @@\n-timeout_seconds: 30\n+timeout_seconds: 60",
            },
            lifetime,
            reviewModel,
            "medium",
            guidance,
          );
          assert.equal(settings.level, "ok");
          assert(assessments.combineOverviewGroup);
          assert.deepEqual(
            await assessments.combineOverviewGroup(
              credentials,
              [
                {
                  path: "private-chapter.md",
                  summary: "Uses the new name in a link.",
                },
                { path: "guide.md", summary: "Renames the guide." },
              ],
              lifetime,
              reviewModel,
              guidance,
            ),
            [{ path: "guide.md", summary: "Readers reach the renamed guide." }],
          );
          assert.deepEqual(Object.keys(settings.scores).sort(), [
            "compatibility",
            "exposure",
            "operations",
            "validity",
          ]);
        }),
      (metrics) => {
        assert.equal(metrics.runtimeStarts, 1);
        assert.equal(metrics.sdkSessions, 5);
        assert.equal(metrics.formatRetries, 1);
        assert.equal(metrics.overviewSchemaSends, 1);
        assert.equal(metrics.inputTokens, 6 * 17);
        assert.equal(metrics.outputTokens, 6 * 10);
      },
    );
    const reply: string[] = [];
    const answer = await service.answerReview(
      credentials,
      {
        evidence: report,
        recentTurns: [],
        question: "Why did the link change?",
      },
      AbortSignal.timeout(60_000),
      reviewModel,
      (delta) => reply.push(delta),
      guidance,
    );
    assert(
      reply.length >= 2,
      "Expected live chat text, not the final answer replayed.",
    );
    assert.equal(
      reply.join(""),
      "The guide was renamed. The link follows its new name.",
    );
    assert.equal(answer, reply.join(""));
    const notes = await service.combineOverviewGroup(
      credentials,
      [{ path: "private-chapter.md", summary: "Uses the new name in a link." }],
      AbortSignal.timeout(60_000),
      reviewModel,
      guidance,
    );
    assert.deepEqual(notes, [
      {
        path: "private-chapter.md",
        summary: "The link follows the renamed guide.",
      },
    ]);
    assert.deepEqual(
      recorded
        .filter((e) => e.action === "combineOverviewGroup")
        .map((e) => e.outcome),
      ["started", "completed", "started", "completed"],
    );
    assert.doesNotMatch(
      JSON.stringify(recorded),
      /private-chapter|smoke-only|Readers reach the renamed guide/,
    );
  } catch (error) {
    throw providerFailure ?? error;
  }
  assert.ifError(providerFailure);
  assert.equal(calls, 11);
  assert(
    chunks.length >= 2,
    "Expected incremental SDK text deltas, not a final-message fallback.",
  );
  assert.equal(chunks.join(""), "Connection verified.");
  assert.deepEqual(await readdir(stateDirectory), []);
  console.log(
    `Bun ${process.versions.bun}: real SDK/CLI, ${calls} local provider turns, connection probe, PR and file summaries, and streamed review chat; isolated state removed.`,
  );
} finally {
  provider.closeAllConnections();
  provider.close();
  await rm(stateDirectory, { recursive: true, force: true });
}
