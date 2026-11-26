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
const chunks: string[] = [];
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
      model,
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
    assert.equal(body.model, model);
    assert.equal(body.stream, true);
    const names = body.tools?.map((tool) => tool.function.name);
    assert.deepEqual(names, ["get_pr_diff"]);
    calls++;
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
    } else {
      assert.equal(calls, 2);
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
    await new CopilotService({ stateDirectory }).testConnection(
      {
        mode: "byok",
        provider: "openai",
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        model,
        apiKey: "smoke-only",
      },
      (text) => chunks.push(text),
      AbortSignal.timeout(60_000),
    );
  } catch (error) {
    throw providerFailure ?? error;
  }
  assert.ifError(providerFailure);
  assert.equal(calls, 2);
  assert(
    chunks.length >= 2,
    "Expected incremental SDK text deltas, not a final-message fallback.",
  );
  assert.equal(chunks.join(""), "Connection verified.");
  assert.deepEqual(await readdir(stateDirectory), []);
  console.log(
    `Bun ${process.versions.bun}: real SDK/CLI, ${calls} local provider turns, mock tool, ${chunks.length} text deltas; isolated state removed.`,
  );
} finally {
  provider.closeAllConnections();
  provider.close();
  await rm(stateDirectory, { recursive: true, force: true });
}
