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
const scores = {
  architecture: { score: 1, reason: "Only documentation files changed." },
  security: { score: 1, reason: "No permissions or data access changed." },
  maintainability: {
    score: 1,
    reason: "The updated guide remains easy to find.",
  },
  performance: {
    score: 1,
    reason: "The text is not part of a running application.",
  },
  complexity: { score: 1, reason: "No new code paths were introduced." },
  correctness: {
    score: 1,
    reason:
      "The edited example changes wording, not what the application does.",
  },
} as const;
const report = {
  summary:
    "The review guide moves to `review-guide.md`, and the README now points readers to that path instead of the old guide. Those edits work together: renaming the guide changes where it can be found, while updating the link preserves the route from the project’s starting page. The PR description mentions the move but not the change inside the guide. Readers who follow the updated link will also see a welcome message in place of the generic hello. The visible changes affect where readers find the instructions and what they read there; neither diff shows a corresponding change to application output.",
  scores,
  rationale:
    "The visible changes affect documentation only. Open the renamed guide and check that its example displays the new greeting. That verifies both the intended move and the wording change in the same place.",
};
const fileReport = {
  summary:
    "The example greeting in `review-guide.md` now welcomes readers to the guide instead of giving a generic hello. Someone following the guide sees a message that refers to the document they are reading. The displayed hunk replaces the greeting on one line; it does not introduce another step for the reader to follow or show a corresponding change to an application message.",
  scores,
  rationale:
    "Only the **example greeting** changes in the supplied diff. Read the updated passage in the rendered guide and confirm that its welcome message matches the new text and still makes sense in the surrounding example. If the example is meant to quote output verbatim, compare that line with the output it illustrates; the displayed diff does not establish whether the two are expected to match.",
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
      assert.match(
        JSON.stringify(body.messages),
        /short review, aim for 90 to 130/,
      );
      const evidence = JSON.stringify(
        body.messages.filter((m) => m.role === "tool"),
      );
      assert.match(evidence, /Move the review guide/);
      assert.match(evidence, /README\.md/);
      assert.match(evidence, /\+Welcome to the guide/);
      assert.match(evidence, /example greeting/);
      frame(response, { role: "assistant", content: JSON.stringify(report) });
      frame(response, {}, "stop");
    } else if (calls === 6) {
      assert.match(
        JSON.stringify(body.messages),
        /medium review, aim for 60 to 90/,
      );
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
        content: JSON.stringify({ ...fileReport, summary: "" }),
      });
      frame(response, {}, "stop");
    } else {
      assert.equal(calls, 7);
      assert.match(
        JSON.stringify(body.messages.at(-1)?.content),
        /at most 90 words/,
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
    const service = new CopilotService({ stateDirectory, loopbackOnly: true });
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
            {
              path: "README.md",
              status: "modified",
              patch: "-[Guide](guide.md)\n+[Guide](review-guide.md)",
              partial: false,
              review: {
                ...fileReport,
                summary: "Points readers to the renamed guide.",
              },
            },
          ],
          scope: "whole PR",
          partial: false,
          coverage: {
            listed: 2,
            reviewed: 2,
            partialDiffs: 0,
            listTruncated: false,
          },
        },
        AbortSignal.timeout(60_000),
        reviewModel,
        "short",
      ),
      { ...report, level: "low", model: reviewModel },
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
      { ...fileReport, level: "low", model: reviewModel },
    );
  } catch (error) {
    throw providerFailure ?? error;
  }
  assert.ifError(providerFailure);
  assert.equal(calls, 7);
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
