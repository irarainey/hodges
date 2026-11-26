import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { appName } from "../src/contracts";
import { CopilotService } from "../src/copilot";

assert(process.versions.bun, "Run this runtime compatibility probe with Bun.");
const model = "smoke-model";
const reviewModel = "smoke-review-model";
const chunks: string[] = [];
const report = {
  summary: "**Documentation:**\n- Renames `review-guide.md`.",
  level: "low",
  rationale: "Only a documentation path changed.",
};
const fileReport = {
  summary: "Changes the greeting in the review guide.",
  level: "low",
  rationale: "Only the **example greeting** changes.",
} as const;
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

// Only the provider is simulated. The service, SDK, spawned platform CLI,
// JSON-RPC, tool dispatch, and assistant delta events are all real.
const provider = createServer(async (request, response) => {
  try {
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/v1/chat/completions");
    assert.equal(request.headers.authorization, "Bearer smoke-only");
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part);
    const body = JSON.parse(Buffer.concat(parts).toString()) as {
      model: string;
      stream: boolean;
      tools?: { function: { name: string } }[];
      messages: { role: string; content: unknown }[];
    };
    assert.equal(body.model, calls < 2 ? model : reviewModel);
    assert.equal(body.stream, true);
    const names = body.tools?.map((tool) => tool.function.name);
    calls++;
    const tool =
      calls <= 2
        ? "get_pr_diff"
        : calls <= 4
          ? "get_pr_evidence"
          : "get_file_diff";
    assert.deepEqual(names, [tool]);
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    if ([1, 3, 5].includes(calls)) {
      frame(response, {
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: "mock-call",
            type: "function",
            function: { name: tool, arguments: "{}" },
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
    } else if (calls === 4) {
      const evidence = JSON.stringify(
        body.messages.filter((m) => m.role === "tool"),
      );
      assert.match(evidence, /Move the review guide/);
      assert.match(evidence, /\+Welcome to the guide/);
      assert.match(evidence, /example greeting/);
      frame(response, { role: "assistant", content: JSON.stringify(report) });
      frame(response, {}, "stop");
    } else {
      assert.equal(calls, 6);
      const evidence = JSON.stringify(
        body.messages.filter((m) => m.role === "tool"),
      );
      assert.match(evidence, /\+Welcome to the guide/);
      assert.match(evidence, /review-guide\.md/);
      assert.doesNotMatch(
        evidence,
        /Move the review guide|smoke-only|fingerprint/,
      );
      frame(response, {
        role: "assistant",
        content: JSON.stringify(fileReport),
      });
      frame(response, {}, "stop");
    }
    response.end("data: [DONE]\n\n");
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
    const service = new CopilotService({ stateDirectory });
    const credentials = {
      mode: "byok",
      provider: "openai",
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      model,
      apiKey: "smoke-only",
    } as const;
    await service.testConnection(
      credentials,
      (text) => chunks.push(text),
      AbortSignal.timeout(60_000),
    );
    assert.deepEqual(
      await service.summarisePull(
        credentials,
        {
          title: "Rename the guide",
          description: "Move the review guide.",
          commits: ["Rename the guide"],
          changes: [
            {
              path: "review-guide.md",
              status: "renamed",
              patch: "-Hello\n+Welcome to the guide",
              partial: false,
              review: fileReport,
            },
          ],
          scope: "whole PR",
          partial: false,
          coverage: {
            listed: 1,
            reviewed: 1,
            partialDiffs: 0,
            listTruncated: false,
          },
        },
        AbortSignal.timeout(60_000),
        reviewModel,
      ),
      { ...report, model: reviewModel },
    );
    assert.deepEqual(
      await service.summariseFile(
        credentials,
        {
          kind: "patch",
          path: "review-guide.md",
          status: "modified",
          fingerprint: "synthetic",
          partial: false,
          patch: "@@ -1 +1 @@\n-Hello\n+Welcome to the guide",
        },
        AbortSignal.timeout(60_000),
        reviewModel,
      ),
      { ...fileReport, model: reviewModel },
    );
  } catch (error) {
    throw providerFailure ?? error;
  }
  assert.ifError(providerFailure);
  assert.equal(calls, 6);
  assert(
    chunks.length >= 2,
    "Expected incremental SDK text deltas, not a final-message fallback.",
  );
  assert.equal(chunks.join(""), "Connection verified.");
  assert.deepEqual(await readdir(stateDirectory), []);
  console.log(
    `Bun ${process.versions.bun}: real SDK/CLI, ${calls} local provider turns, connection probe and grounded PR and file summaries; isolated state removed.`,
  );
} finally {
  provider.closeAllConnections();
  provider.close();
  await rm(stateDirectory, { recursive: true, force: true });
}
