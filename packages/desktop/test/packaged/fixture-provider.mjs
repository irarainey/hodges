// Package-test companion, not part of the application bundle.
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const key = randomUUID();
const model = `trial-${randomUUID()}`;
const token = `hodges-synthetic-${randomUUID()}`;
const device = `private-device-${randomUUID()}`;
const refresh = `private-refresh-${randomUUID()}`;
const userCode = "CODE-TEST";
let pending = true;
const nonce = randomUUID().slice(0, 8);
const path = `src/read-${nonce}.ts`;
const line = `+const timeoutMs = 30_000; // ${nonce}`;
const row = (number, title) => ({
  number,
  title,
  state: "open",
  changed_files: 1,
  commits: 1,
  body: "",
  comments: 0,
  review_comments: 0,
  mergeable: true,
  user: { id: 1, login: "fixture" },
  head: { ref: "longer-timeout", sha: "1".repeat(40) },
  base: { ref: "main", sha: "2".repeat(40) },
});
const chosen = row(37, "Allow slower reads");
const report = {
  summary: "The timeout now allows thirty seconds for a repository read.",
  scores: 0,
  findings: [],
};
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (
    req.method === "POST" &&
    url.pathname.startsWith("/login/") &&
    !req.headers.authorization
  ) {
    const parts = [];
    for await (const part of req) parts.push(part);
    const body = new URLSearchParams(Buffer.concat(parts).toString());
    if (body.get("client_id") === "hodges-offline-test") {
      let data;
      if (url.pathname === "/login/device/code" && body.size === 1) {
        pending = true;
        data = {
          user_code: userCode,
          device_code: device,
          interval: 1,
          expires_in: 60,
        };
      } else if (
        url.pathname === "/login/oauth/access_token" &&
        body.get("device_code") === device &&
        body.get("grant_type") ===
          "urn:ietf:params:oauth:grant-type:device_code"
      ) {
        data = pending
          ? { error: "authorization_pending" }
          : { access_token: token, refresh_token: refresh, expires_in: 3600 };
        pending = false;
      }
      if (data) {
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(data));
        return;
      }
    }
    res.writeHead(400).end();
    return;
  }
  if (req.method === "GET" && req.headers.authorization === `Bearer ${token}`) {
    let data;
    if (
      url.pathname === "/repos/example/trial/pulls" &&
      url.searchParams.get("state") === "open" &&
      url.searchParams.get("page") === "1"
    ) {
      data = [chosen];
    } else if (url.pathname === "/repos/example/trial/pulls/37") data = chosen;
    else if (url.pathname === "/repos/example/trial/pulls/37/files")
      data = [
        {
          filename: path,
          status: "modified",
          patch: `@@ -1 +1 @@\n-const timeoutMs = 1000;\n${line}`,
          additions: 1,
          deletions: 1,
        },
      ];
    else {
      if (url.pathname === "/user") data = { id: 2, login: "reader" };
      else if (url.pathname === "/repos/example/trial")
        data = { default_branch: "main" };
      else if (url.pathname.includes("/compare/"))
        data = { ahead_by: 1, behind_by: 0 };
      else if (url.pathname.endsWith("/pulls/37/commits"))
        data = [
          {
            sha: chosen.head.sha,
            parents: [{ sha: chosen.base.sha }],
            commit: { message: "Allow slower reads" },
          },
        ];
      else if (/\/(reviews|comments)$/.test(url.pathname)) data = [];
    }
    if (data) {
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(data));
      return;
    }
    res.writeHead(404).end();
    return;
  }
  if (
    req.method !== "POST" ||
    req.url !== "/v1/chat/completions" ||
    req.headers.authorization !== `Bearer ${key}`
  ) {
    res.writeHead(401).end();
    return;
  }
  const parts = [];
  for await (const part of req) parts.push(part);
  const body = JSON.parse(Buffer.concat(parts).toString());
  const evidence = JSON.stringify(body.messages);
  const overview = evidence.includes("changeCount");
  const description = evidence.includes("Check the PR title and description");
  if (
    body.model !== model ||
    body.tools?.length ||
    !evidence.includes(path) ||
    (!overview && !description && !evidence.includes(line)) ||
    evidence.includes("unselected-only") ||
    evidence.includes(key) ||
    evidence.includes(token)
  ) {
    process.stderr.write("Fixture rejected unexpected model evidence.\n");
    res.writeHead(400).end();
    return;
  }
  process.stdout.write("authenticated review\n");
  await delay(3500);
  if (existsSync(join(process.env.LOCALAPPDATA, "deny-model"))) {
    res
      .writeHead(401, { "Content-Type": "application/json" })
      .end(JSON.stringify({ error: { message: "Trial model unavailable" } }));
    return;
  }
  res.writeHead(200, { "Content-Type": "application/json" }).end(
    JSON.stringify({
      id: "trial-completion",
      object: "chat.completion",
      created: 1,
      model,
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: JSON.stringify(
              description
                ? {
                    verdict: "Clear",
                    explanation: {
                      reason: "The title describes the longer timeout.",
                    },
                    note: null,
                  }
                : overview
                  ? {
                      changeCount: 1,
                      scores: Object.fromEntries(
                        [
                          "security",
                          "maintainability",
                          "performance",
                          "correctness",
                        ].map((key) => [
                          key,
                          {
                            score: 0,
                            reason: "Only the read timeout changes.",
                          },
                        ]),
                      ),
                      summary:
                        "Repository reads now have thirty seconds to complete.",
                    }
                  : report,
            ),
          },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 17, completion_tokens: 10, total_tokens: 27 },
    }),
  );
});
server.listen(0, "127.0.0.1", () => {
  // Anonymous pipe to the UI driver, never a file, command line or app log.
  process.stdout.write(
    `${JSON.stringify({ endpoint: `http://127.0.0.1:${server.address().port}/v1`, model, key, token, device, refresh, userCode, path, line, authHash: createHash("sha256").update(`Bearer ${token}`).digest("hex") })}\n`,
  );
});
