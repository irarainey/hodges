import { isInlineComments } from "@workspace/core/contracts";
import {
  readInlineComments,
  readPullComments,
} from "@workspace/core/inline-comments";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  activityLog,
  diagnosticLine,
} from "../../src/observability/activity-log";
import {
  hostFinish,
  withHostDiagnostics,
} from "../../src/observability/host-diagnostics";

const head = "a".repeat(40);
const base = "b".repeat(40);
const start = "c".repeat(40);
const revision = JSON.stringify([head, base]);
const pull = { number: 7, head: { sha: head }, base: { sha: base } };
const createdAt = "2026-01-02T03:04:05Z";
const credentials = { mode: "github", token: "private-model-token" } as const;
const path = "renamed.ts";
const author = "A reader";
const body = "<script>private review text</script>";
const grant = (url: string) => ({
  url,
  auth: "token" as const,
  token: "private-repo-token",
});
const gh = grant("https://github.com/acme/tool");
const gl = grant("https://gitlab.com/group/sub/tool");
const az = grant("https://dev.azure.com/org/proj/_git/tool");
const ghPull = "https://api.github.com/repos/acme/tool/pulls/7";
const glPull =
  "https://gitlab.com/api/v4/projects/group%2Fsub%2Ftool/merge_requests/7";
const azRepo = "https://dev.azure.com/org/proj/_apis/git/repositories";
const repoId = "11111111-2222-3333-4444-555555555555";
const azPull = `${azRepo}/${repoId}/pullrequests/7`;
const display = { path, side: "new", line: 9, author, createdAt, body };

function provider(
  read: (endpoint: string, params: URLSearchParams) => Response,
  threads?: (request: RequestInit) => Response,
) {
  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      expect(init?.redirect).toBe("error");
      const url = new URL(String(input));
      if (threads && url.href === "https://api.github.com/graphql" && init)
        return threads(init);
      expect(init?.method).toBe("GET");
      return read(`${url.origin}${url.pathname}`, url.searchParams);
    });
  onTestFinished(() => spy.mockRestore());
  return spy;
}

it("follows GitHub page numbers on the granted PR, accepting current sides and replies but never original positions", async () => {
  const note = {
    id: 1,
    subject_type: "line",
    commit_id: head,
    path,
    side: "RIGHT",
    line: 9,
    created_at: createdAt,
    user: { login: author, email: "private@example.org" },
    body,
  };
  const spy = provider(
    (endpoint, params) => {
      if (endpoint === ghPull) return Response.json(pull);
      expect(endpoint).toBe(`${ghPull}/comments`);
      if (params.get("page") === "1") {
        return Response.json(
          [
            note,
            { ...note, id: 2, line: null, original_line: 9, position: null },
            {
              ...note,
              id: 3,
              subject_type: "file",
              position: null,
              line: null,
            },
            { ...note, id: 4, side: "LEFT", line: 17 },
            { ...note, id: 5, commit_id: base },
            { ...note, id: 6, line: undefined, position: 9 },
          ],
          { headers: { link: '<https://other.invalid/private>; rel="next"' } },
        );
      }
      expect(params.get("page")).toBe("2");
      const reply = { created_at: createdAt, user: note.user, body: "reply" };
      return Response.json([
        note,
        { ...reply, id: 7, in_reply_to_id: 1, path },
        { ...reply, id: 8, in_reply_to_id: 2 },
      ]);
    },
    (request) => {
      expect(request.method).toBe("POST");
      const { query, variables } = JSON.parse(String(request.body));
      expect(query).toMatch(/^query ReviewThreads/);
      expect(query).not.toContain("mutation");
      expect(variables).toMatchObject({
        owner: "acme",
        name: "tool",
        number: 7,
      });
      const second = variables.after === "next";
      return Response.json({
        data: {
          repository: {
            pullRequest: {
              reviewThreads: {
                nodes: [
                  {
                    isResolved: !second,
                    comments: {
                      nodes: [{ fullDatabaseId: second ? "3" : "1" }],
                    },
                  },
                ],
                pageInfo: { hasNextPage: !second, endCursor: "next" },
              },
            },
          },
        },
      });
    },
  );
  const comments = await readInlineComments(gh, credentials, 7, revision);
  expect(comments).toEqual([
    { ...display, id: "1", status: "resolved" },
    { path, author, createdAt, body, id: "3", status: "open" },
    { ...display, id: "4", side: "old", line: 17 },
    { ...display, id: "7", parentId: "1", body: "reply", status: "resolved" },
  ]);
  expect(isInlineComments(comments)).toBe(true);
  expect(spy).toHaveBeenCalledTimes(6);
});

it("keeps GitHub comments without guessing a status when review threads are unavailable", async () => {
  const spy = provider(
    (endpoint) => {
      if (endpoint === ghPull) return Response.json(pull);
      return Response.json([
        {
          id: 1,
          commit_id: head,
          path,
          side: "RIGHT",
          line: 9,
          created_at: createdAt,
          user: { login: author },
          body,
        },
      ]);
    },
    () => Response.json({ errors: [{ message: "private" }] }),
  );
  expect(await readInlineComments(gh, credentials, 7, revision)).toEqual([
    { ...display, id: "1" },
  ]);
  expect(spy).toHaveBeenCalledTimes(4);
});

it("reads GitLab discussion replies on the current diff refs and uses the rename destination for both sides", async () => {
  const refs = { head_sha: head, base_sha: base, start_sha: start };
  const position = {
    ...refs,
    position_type: "text",
    new_path: path,
    old_path: "old.ts",
    old_line: 2,
  };
  const note = {
    id: 21,
    type: "DiffNote",
    position,
    author: { name: author },
    created_at: createdAt,
    body,
    system: false,
  };
  provider((endpoint, params) => {
    if (endpoint === glPull)
      return Response.json({ iid: 7, sha: head, diff_refs: refs });
    expect(endpoint).toBe(`${glPull}/discussions`);
    if (params.get("page") === "2")
      return Response.json([
        {
          notes: [{ ...note, id: 25, position: { ...position, new_line: 9 } }],
        },
        {
          notes: [
            {
              ...note,
              id: 28,
              position: { ...position, position_type: "file" },
            },
          ],
        },
      ]);
    return Response.json(
      [
        {
          notes: [
            { ...note, resolvable: true, resolved: true },
            {
              ...note,
              id: 22,
              type: "DiscussionNote",
              position: null,
              body: "reply",
            },
            { ...note, id: 23, position: { ...position, head_sha: start } },
            { ...note, id: 24, system: true },
          ],
        },
        ...[
          { base_sha: start },
          { head_sha: start },
          { start_sha: base },
          { position_type: "image" },
        ].map((override) => ({
          notes: [
            { ...note, id: 26, position: { ...position, ...override } },
            { ...note, id: 27, position: null },
          ],
        })),
        { notes: [{ ...note, type: "DiscussionNote", position: undefined }] },
      ],
      { headers: { "x-next-page": "2" } },
    );
  });
  expect(await readInlineComments(gl, credentials, 7, revision)).toEqual([
    { ...display, id: "21", side: "old", line: 2, status: "resolved" },
    {
      ...display,
      id: "22",
      parentId: "21",
      status: "resolved",
      side: "old",
      line: 2,
      body: "reply",
    },
    { ...display, id: "25" },
    { path, author, createdAt, body, id: "28" },
  ]);
});

function azureProvider(
  threads: (params: URLSearchParams) => Response,
  previousBase?: string,
) {
  return provider((endpoint, params) => {
    expect(params.get("api-version")).toBe("7.1");
    if (endpoint === `${azRepo}/tool`) return Response.json({ id: repoId });
    if (endpoint === azPull)
      return Response.json({ pullRequestId: 7, repository: { id: repoId } });
    if (endpoint === `${azPull}/iterations`)
      return Response.json({
        value: [
          ...(previousBase
            ? [
                {
                  id: 2,
                  sourceRefCommit: { commitId: start },
                  commonRefCommit: { commitId: previousBase },
                },
              ]
            : []),
          {
            id: 3,
            sourceRefCommit: { commitId: head },
            commonRefCommit: { commitId: base },
          },
        ],
      });
    expect(endpoint).toBe(`${azPull}/threads`);
    if (params.has("$baseIteration")) {
      expect(params.get("$iteration")).toBe("3");
      expect(params.get("$baseIteration")).toBe("3");
    }
    return threads(params);
  });
}

it("uses the current Azure iteration or its tracked positions, retaining text replies but not system or deleted comments", async () => {
  const current = { firstComparingIteration: 3, secondComparingIteration: 3 };
  const prior = { firstComparingIteration: 1, secondComparingIteration: 2 };
  const comment = {
    id: 1,
    author: { displayName: author },
    publishedDate: createdAt,
    content: body,
    commentType: "text",
  };
  const thread = {
    id: 30,
    pullRequestThreadContext: { iterationContext: current },
    threadContext: {
      filePath: "/renamed.ts",
      rightFileStart: { line: 8 },
      rightFileEnd: { line: 9 },
    },
    comments: [comment],
  };
  const left = { filePath: "/old.ts", leftFileStart: { line: 2 } };
  const token = "opaque+&token=next";
  azureProvider((params) => {
    const cursor = params.get("continuationToken");
    if (cursor) {
      expect(cursor).toBe(token);
      return Response.json({
        value: [
          {
            ...thread,
            id: 32,
            threadContext: left,
            pullRequestThreadContext: {
              iterationContext: prior,
              trackingCriteria: { ...current, origLeftFileStart: { line: 99 } },
            },
          },
        ],
      });
    }
    return Response.json(
      {
        value: [
          {
            ...thread,
            comments: [
              comment,
              { ...comment, id: 2, parentCommentId: 1 },
              { ...comment, id: 3, isDeleted: true },
              { ...comment, id: 4, commentType: "system" },
            ],
          },
          {
            ...thread,
            id: 31,
            pullRequestThreadContext: { iterationContext: prior },
          },
          {
            ...thread,
            id: 33,
            threadContext: left,
            pullRequestThreadContext: {
              iterationContext: {
                firstComparingIteration: 2,
                secondComparingIteration: 3,
              },
            },
          },
          { ...thread, id: 34, threadContext: null },
          { ...thread, id: 35, pullRequestThreadContext: null },
          { ...thread, id: 36, isDeleted: true },
          {
            ...thread,
            id: 37,
            status: "active",
            threadContext: { filePath: "/renamed.ts" },
          },
          {
            ...thread,
            id: 38,
            threadContext: { filePath: "renamed.ts" },
            pullRequestThreadContext: {
              iterationContext: prior,
              trackingCriteria: { ...current, origFilePath: "/old.ts" },
            },
          },
          {
            ...thread,
            id: 39,
            threadContext: { filePath: "/renamed.ts" },
            pullRequestThreadContext: {
              iterationContext: prior,
              trackingCriteria: {
                ...current,
                origRightFileStart: { line: 12 },
              },
            },
          },
          {
            ...thread,
            id: 40,
            threadContext: { filePath: "/old.ts" },
            pullRequestThreadContext: {
              iterationContext: prior,
              trackingCriteria: prior,
            },
          },
          {
            ...thread,
            id: 41,
            pullRequestThreadContext: {
              iterationContext: current,
              trackingCriteria: {
                firstComparingIteration: 0,
                secondComparingIteration: 0,
              },
            },
          },
          {
            ...thread,
            id: 42,
            threadContext: null,
            pullRequestThreadContext: {
              trackingCriteria: {
                ...current,
                origFilePath: "/old.ts",
                origRightFileStart: { line: 99 },
              },
            },
          },
        ],
      },
      { headers: { "x-ms-continuationtoken": token } },
    );
  });
  const unplaced = (id: number, path = "/renamed.ts") => ({
    id: `${id}:1`,
    path,
    author,
    createdAt,
    body,
    unplaced: true,
  });
  const comments = await readInlineComments(az, credentials, 7, revision);
  expect(isInlineComments(comments)).toBe(true);
  expect(comments).toEqual([
    { ...display, id: "30:1", path: "/renamed.ts" },
    { ...display, id: "30:2", parentId: "30:1", path: "/renamed.ts" },
    { ...unplaced(31), reported: { side: "new", line: 9, iteration: 2 } },
    {
      ...unplaced(33, "/old.ts"),
      reported: { side: "old", line: 2, iteration: 2 },
    },
    { ...unplaced(35), reported: { side: "new", line: 9 } },
    {
      id: "37:1",
      path: "/renamed.ts",
      author,
      createdAt,
      body,
      status: "open",
    },
    { id: "38:1", path: "renamed.ts", author, createdAt, body },
    { ...unplaced(39), reported: { side: "new", line: 12, iteration: 2 } },
    unplaced(40, "/old.ts"),
    { ...display, id: "41:1", path: "/renamed.ts" },
    { ...unplaced(42, "/old.ts"), reported: { side: "new", line: 99 } },
    { ...display, id: "32:1", path: "/old.ts", side: "old", line: 2 },
  ]);
});

it("fills missing Azure positions per thread, keeping confirmed lines, replies and posted text", async () => {
  const note = {
    id: 1,
    author: { displayName: author },
    publishedDate: createdAt,
    content: body,
    commentType: "text",
  };
  const current = { firstComparingIteration: 3, secondComparingIteration: 3 };
  const thread = (id: number, line?: number) => ({
    id,
    comments: [note],
    threadContext: {
      filePath: path,
      ...(line && { rightFileStart: { line } }),
    },
    pullRequestThreadContext: { iterationContext: current },
  });
  const comparisons: string[] = [];
  azureProvider((params) => {
    if (params.has("$baseIteration")) {
      comparisons.push("both");
      return Response.json({
        value: [
          thread(1, 9),
          {
            ...thread(2),
            comments: [note, { ...note, id: 2, parentCommentId: 1 }],
          },
          thread(3),
          { ...thread(4), threadContext: null },
        ],
      });
    }
    if (params.has("$iteration")) {
      comparisons.push("right");
      expect(params.get("$iteration")).toBe("3");
      return Response.json({
        value: [
          thread(1, 100),
          { ...thread(2, 45), comments: [{ ...note, content: "different" }] },
          thread(3),
          thread(4, 112),
        ],
      });
    }
    comparisons.push("original");
    return Response.json({
      value: [
        {
          ...thread(3),
          threadContext: null,
          pullRequestThreadContext: {
            iterationContext: current,
            trackingCriteria: {
              origFilePath: path,
              origLeftFileEnd: { line: 37 },
            },
          },
        },
      ],
    });
  });
  expect(await readInlineComments(az, credentials, 7, revision)).toEqual([
    { ...display, id: "1:1" },
    { ...display, id: "2:1", line: 45 },
    { ...display, id: "2:2", parentId: "2:1", line: 45 },
    { ...display, id: "3:1", side: "old", line: 37 },
    { ...display, id: "4:1", line: 112 },
  ]);
  expect(comparisons).toEqual(["both", "right", "original"]);
});

it.each([base, start])(
  "recovers empty Azure listings but only reuses Before lines on the same base (%s)",
  async (previousBase) => {
    azureProvider(
      (params) =>
        Response.json({
          value: params.has("$iteration")
            ? []
            : [
                {
                  id: 4,
                  comments: [
                    {
                      id: 1,
                      author: { displayName: author },
                      publishedDate: createdAt,
                      content: body,
                      commentType: "text",
                    },
                  ],
                  threadContext: { filePath: path, leftFileEnd: { line: 37 } },
                  pullRequestThreadContext: {
                    iterationContext: {
                      firstComparingIteration: 2,
                      secondComparingIteration: 2,
                    },
                  },
                },
              ],
        }),
      previousBase,
    );
    const position = { side: "old", line: 37 };
    expect(await readInlineComments(az, credentials, 7, revision)).toEqual([
      {
        id: "4:1",
        author,
        createdAt,
        body,
        path,
        ...(previousBase === base
          ? position
          : { unplaced: true, reported: { ...position, iteration: 2 } }),
      },
    ]);
  },
);

it("keeps the reported Azure line when alternate tracking fails", async () => {
  const spy = azureProvider((params) => {
    if (!params.has("$baseIteration"))
      return new Response(null, { status: 503 });
    return Response.json({
      value: [
        {
          id: 1,
          comments: [
            {
              id: 1,
              author: { displayName: author },
              publishedDate: createdAt,
              content: body,
              commentType: "text",
            },
          ],
          threadContext: { filePath: path, rightFileEnd: { line: 45 } },
          pullRequestThreadContext: {
            iterationContext: { secondComparingIteration: 2 },
          },
        },
      ],
    });
  });
  const comments = await readInlineComments(az, credentials, 7, revision);
  expect(comments).toEqual([
    {
      id: "1:1",
      author,
      createdAt,
      body,
      path,
      unplaced: true,
      reported: { side: "new", line: 45, iteration: 2 },
    },
  ]);
  expect(spy).toHaveBeenCalledTimes(5);
});

it("places Azure spans using the live side, ignoring empty tracking fields and zero placeholders", async () => {
  const current = { firstComparingIteration: 3, secondComparingIteration: 3 };
  const prior = { firstComparingIteration: 2, secondComparingIteration: 2 };
  const thread = {
    comments: [
      {
        id: 1,
        author: { displayName: author },
        publishedDate: createdAt,
        content: body,
        commentType: "text",
      },
    ],
    pullRequestThreadContext: {
      iterationContext: current,
      trackingCriteria: {},
    },
  };
  const right = {
    filePath: path,
    rightFileStart: { line: 9 },
    rightFileEnd: { line: 9 },
  };
  const both = {
    ...right,
    leftFileStart: { line: 4 },
    leftFileEnd: { line: 4 },
  };
  azureProvider(() =>
    Response.json({
      value: [
        {
          ...thread,
          id: 1,
          threadContext: {
            ...right,
            leftFileStart: { line: 0 },
            leftFileEnd: { line: 0 },
          },
        },
        {
          ...thread,
          id: 2,
          threadContext: {
            filePath: path,
            leftFileStart: { line: 4 },
            rightFileEnd: { line: 0 },
          },
        },
        {
          ...thread,
          id: 3,
          threadContext: both,
          pullRequestThreadContext: {
            iterationContext: prior,
            trackingCriteria: { ...current, origLeftFileStart: { line: 18 } },
          },
        },
        { ...thread, id: 4, threadContext: both },
        {
          ...thread,
          id: 5,
          threadContext: { ...right, rightFileEnd: { line: 0 } },
        },
        {
          ...thread,
          id: 6,
          threadContext: { ...right, rightFileEnd: { line: 7 } },
        },
        {
          ...thread,
          id: 7,
          threadContext: right,
          pullRequestThreadContext: {
            iterationContext: current,
            trackingCriteria: prior,
          },
        },
      ],
    }),
  );
  const left = { ...display, side: "old", line: 4 };
  expect(await readInlineComments(az, credentials, 7, revision)).toEqual([
    { ...display, id: "1:1" },
    { ...left, id: "2:1" },
    { ...left, id: "3:1" },
    { ...display, id: "4:1" },
    { ...display, id: "5:1" },
    { id: "6:1", path, author, createdAt, body, unplaced: true },
    {
      id: "7:1",
      path,
      author,
      createdAt,
      body,
      unplaced: true,
      reported: { side: "new", line: 9, iteration: 2 },
    },
  ]);
});

it.each([
  "unchanged",
  "edited",
  "partial",
  "unavailable",
  "shifted",
  "replaced",
  "expanded",
  "shifted expansion",
  "multiple removed",
])(
  "checks both Azure threads and their replies across pushes even when one has no tracking ID (%s)",
  async (scenario) => {
    const revised = ["replaced", "expanded", "shifted expansion"].includes(
      scenario,
    );
    const shifted = scenario === "shifted" || scenario === "shifted expansion";
    const compareText = revised || shifted || scenario === "multiple removed";
    const note = {
      id: 1,
      author: { displayName: author },
      publishedDate: createdAt,
      content: body,
      commentType: "text",
    };
    const spy = provider((endpoint, params) => {
      if (endpoint === `${azRepo}/tool`) return Response.json({ id: repoId });
      if (endpoint === azPull)
        return Response.json({ pullRequestId: 7, repository: { id: repoId } });
      if (endpoint === `${azPull}/iterations`)
        return Response.json({
          value: [
            {
              id: 2,
              sourceRefCommit: { commitId: start },
              commonRefCommit: { commitId: base },
            },
            {
              id: 3,
              sourceRefCommit: { commitId: head },
              commonRefCommit: { commitId: base },
            },
          ],
        });
      if (endpoint === `${azPull}/threads`)
        return Response.json({
          value: [
            {
              id: 7,
              comments: [note, { ...note, id: 2, parentCommentId: 1 }],
              threadContext: {
                filePath: "/first.ts",
                rightFileStart: { line: 112 },
                rightFileEnd: { line: 112 },
              },
              pullRequestThreadContext: {
                iterationContext: {
                  firstComparingIteration: 2,
                  secondComparingIteration: 2,
                },
              },
            },
            {
              id: 8,
              comments: [note, { ...note, id: 2, parentCommentId: 1 }],
              threadContext: {
                filePath: path,
                rightFileStart: { line: 45 },
                rightFileEnd: { line: 45 },
              },
              pullRequestThreadContext: {
                changeTrackingId: 42,
                iterationContext: {
                  firstComparingIteration: 2,
                  secondComparingIteration: 2,
                },
              },
            },
          ],
        });
      if (endpoint === `${azRepo}/${repoId}/items`) {
        expect(params.get("path")).toBe("/first.ts");
        const version = params.get("versionDescriptor.version");
        expect([start, head]).toContain(version);
        const lines = Array.from({ length: 120 }, (_, i) => `statement ${i}`);
        if (version === head) {
          if (scenario === "replaced") lines[111] = "different";
          if (scenario === "expanded" || scenario === "shifted expansion")
            lines.splice(111, 1, "new condition", "updated check");
          if (scenario === "multiple removed") lines.splice(111, 2, "combined");
          if (shifted) lines.unshift("inserted");
        }
        return Response.json({ content: lines.join("\n") });
      }
      expect(endpoint).toBe(`${azPull}/iterations/3/changes`);
      expect(params.get("$compareTo")).toBe("2");
      if (scenario === "unavailable")
        return new Response(null, { status: 503 });
      return Response.json({
        changeEntries: [
          {
            changeTrackingId: scenario === "edited" ? 42 : 5,
            item: { path: compareText ? "/first.ts" : "/other.ts" },
            changeType: "edit",
          },
        ],
        nextSkip: scenario === "partial" ? 100 : 0,
      });
    });
    const first =
      revised || shifted || ["unchanged", "edited"].includes(scenario)
        ? {
            ...display,
            path: "/first.ts",
            line: shifted ? 113 : 112,
            ...(revised && { earlierVersion: true }),
          }
        : {
            path: "/first.ts",
            author,
            createdAt,
            body,
            unplaced: true,
            reported: { side: "new", line: 112, iteration: 2 },
          };
    const position =
      scenario === "unchanged" || compareText
        ? { ...display, line: 45 }
        : {
            path,
            author,
            createdAt,
            body,
            unplaced: true,
            reported: { side: "new", line: 45, iteration: 2 },
          };
    expect(await readInlineComments(az, credentials, 7, revision)).toEqual([
      { ...first, id: "7:1" },
      { ...first, id: "7:2", parentId: "7:1" },
      { ...position, id: "8:1" },
      { ...position, id: "8:2", parentId: "8:1" },
    ]);
    expect(spy).toHaveBeenCalledTimes(compareText ? 8 : 6);
  },
);

it.each([
  { changeType: "edit, rename", threadPath: "/old.ts", outcome: "shifted" },
  { changeType: 10, threadPath: "/new.ts", outcome: "unchanged" },
  { changeType: "rename", threadPath: "/old.ts", outcome: "unchanged" },
  { changeType: "rename, edit", threadPath: "/new.ts", outcome: "revised" },
  {
    changeType: "rename, edit",
    threadPath: "/old.ts",
    outcome: "untracked revision",
  },
  { changeType: "edit", threadPath: "/new.ts", outcome: "revised" },
  { changeType: "edit, rename", threadPath: "/new.ts", outcome: "removed" },
  { changeType: "edit, rename", threadPath: "/new.ts", outcome: "mismatch" },
])(
  "follows the second Azure thread across pushes ($changeType, $outcome)",
  async ({ changeType, threadPath, outcome }) => {
    const note = {
      id: 1,
      author: { displayName: author },
      publishedDate: createdAt,
      content: body,
      commentType: "text",
    };
    const reads: string[] = [];
    provider((endpoint, params) => {
      if (endpoint === `${azRepo}/tool`) return Response.json({ id: repoId });
      if (endpoint === azPull)
        return Response.json({ pullRequestId: 7, repository: { id: repoId } });
      if (endpoint === `${azPull}/iterations`)
        return Response.json({
          value: [
            {
              id: 2,
              sourceRefCommit: { commitId: start },
              commonRefCommit: { commitId: base },
            },
            {
              id: 3,
              sourceRefCommit: { commitId: head },
              commonRefCommit: { commitId: base },
            },
          ],
        });
      if (endpoint === `${azPull}/threads`)
        return Response.json({
          value: [
            {
              id: 8,
              comments: [note, { ...note, id: 2, parentCommentId: 1 }],
              threadContext: {
                filePath: threadPath,
                rightFileStart: { line: 45 },
                rightFileEnd: { line: 45 },
              },
              pullRequestThreadContext: {
                changeTrackingId:
                  outcome === "untracked revision" ? undefined : 42,
                iterationContext: {
                  firstComparingIteration: 2,
                  secondComparingIteration: 2,
                },
              },
            },
          ],
        });
      if (endpoint === `${azPull}/iterations/3/changes`) {
        expect(params.get("$compareTo")).toBe("2");
        return Response.json({
          changeEntries: [
            {
              changeTrackingId: outcome === "mismatch" ? 43 : 42,
              changeType,
              originalPath: changeType === "edit" ? "/new.ts" : "/old.ts",
              item: { path: "/new.ts" },
            },
          ],
        });
      }
      expect(endpoint).toBe(`${azRepo}/${repoId}/items`);
      const version = params.get("versionDescriptor.version");
      expect([start, head]).toContain(version);
      const expected =
        version === start && changeType !== "edit" ? "/old.ts" : "/new.ts";
      expect(params.get("path")).toBe(expected);
      reads.push(expected);
      const lines = Array.from({ length: 60 }, (_, i) => `statement ${i}`);
      if (version === head) {
        if (outcome === "shifted") lines.unshift("inserted");
        if (outcome === "removed") lines.splice(44, 1);
        if (outcome === "revised" || outcome === "untracked revision")
          lines[44] = "updated statement";
      }
      return Response.json({ content: lines.join("\n") });
    });
    const comments = await readInlineComments(az, credentials, 7, revision);
    expect(isInlineComments(comments)).toBe(true);
    expect(comments).toHaveLength(2);
    for (const comment of comments) {
      if (["removed", "mismatch", "untracked revision"].includes(outcome))
        expect(comment).toMatchObject({ unplaced: true, path: "/new.ts" });
      else
        expect(comment).toMatchObject({
          path: "/new.ts",
          side: "new",
          line: outcome === "shifted" ? 46 : 45,
          ...(outcome === "revised" && { earlierVersion: true }),
        });
    }
    expect(reads).toHaveLength(outcome === "mismatch" ? 0 : 2);
  },
);

it("keeps Azure file threads and replies without guessing lines on PRs without iterations", async () => {
  const comment = {
    id: 1,
    author: { displayName: author },
    publishedDate: createdAt,
    content: body,
    commentType: "text",
  };
  provider((endpoint, params) => {
    if (endpoint === `${azRepo}/tool`) return Response.json({ id: repoId });
    if (endpoint === azPull)
      return Response.json({
        pullRequestId: 7,
        repository: { id: repoId },
        supportsIterations: false,
        lastMergeSourceCommit: { commitId: head },
        lastMergeTargetCommit: { commitId: base },
      });
    expect(endpoint).toBe(`${azPull}/threads`);
    expect(params.has("$iteration")).toBe(false);
    expect(params.has("$baseIteration")).toBe(false);
    return Response.json({
      value: [
        {
          id: 1,
          threadContext: { filePath: path, rightFileStart: { line: 99 } },
          comments: [comment, { ...comment, id: 2, parentCommentId: 1 }],
        },
        { id: 2, threadContext: null, comments: [comment] },
        { id: 3, threadContext: { filePath: path }, comments: [comment] },
      ],
    });
  });
  const lines: string[] = [];
  const log = activityLog("desktop", (record) =>
    lines.push(diagnosticLine(record)),
  );
  const file = { path, author, createdAt, body };
  const comments = await withHostDiagnostics(async () => {
    const finish = hostFinish(log("getInlineComments"));
    const rows = await readInlineComments(az, credentials, 7, revision);
    finish("completed");
    return rows;
  });
  const reported = { side: "new", line: 99 };
  expect(comments).toEqual([
    { ...file, id: "1:1", unplaced: true, reported },
    { ...file, id: "1:2", parentId: "1:1", unplaced: true, reported },
    { ...file, id: "3:1" },
  ]);
  await withHostDiagnostics(async () => {
    const finish = hostFinish(log("getPullComments"));
    await readPullComments(az, credentials, 7, new AbortController().signal);
    finish("completed");
  });
  expect(lines.join("")).toContain("unplacedComments=2");
  expect(lines.join("")).toContain("azureMissingIteration=2");
  expect(lines.join("")).toContain("discussionComments=1");
  expect(lines.join("")).not.toMatch(
    /private|renamed\.ts|A reader|dev\.azure\.com/,
  );
});

it("rejects repeated Azure cursors rather than looping or returning partial results", async () => {
  const spy = azureProvider(() =>
    Response.json(
      { value: [] },
      { headers: { "x-ms-continuationtoken": "stuck" } },
    ),
  );
  await expect(
    readInlineComments(az, credentials, 7, revision),
  ).rejects.toThrow("unexpected comment data");
  expect(spy).toHaveBeenCalledTimes(5);
});

it("rejects a stale base before reading comment text", async () => {
  const spy = provider((endpoint) => {
    expect(endpoint).toBe(ghPull);
    return Response.json({ ...pull, base: { sha: start } });
  });
  await expect(
    readInlineComments(gh, credentials, 7, revision),
  ).rejects.toThrow("revision has changed");
  expect(spy).toHaveBeenCalledTimes(1);
});

it("discards live GitHub positions when the PR is retargeted with the same head during the read", async () => {
  let baseSha = base;
  const spy = provider((endpoint) => {
    if (endpoint === ghPull)
      return Response.json({ ...pull, base: { sha: baseSha } });
    expect(endpoint).toBe(`${ghPull}/comments`);
    baseSha = start;
    return Response.json([
      {
        id: 1,
        commit_id: head,
        path,
        side: "LEFT",
        line: 9,
        created_at: createdAt,
        user: { login: author },
        body,
      },
    ]);
  });
  await expect(
    readInlineComments(gh, credentials, 7, revision),
  ).rejects.toThrow("revision has changed");
  expect(spy).toHaveBeenCalledTimes(3);
});

it("does not fetch another page or return partial data after cancellation", async () => {
  const controller = new AbortController();
  const spy = provider((endpoint) => {
    if (endpoint === ghPull) return Response.json(pull);
    controller.abort();
    return Response.json([], { headers: { link: '<other>; rel="next"' } });
  });
  await expect(
    readInlineComments(gh, credentials, 7, revision, controller.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(spy).toHaveBeenCalledTimes(2);
});

it("combines paginated GitHub discussion with submitted review bodies, never diff or pending comments", async () => {
  const row = { id: 1, user: { login: author }, created_at: createdAt, body };
  provider((endpoint, params) => {
    if (endpoint === ghPull) return Response.json({ number: 7 });
    if (
      endpoint === "https://api.github.com/repos/acme/tool/issues/7/comments"
    ) {
      return params.get("page") === "1"
        ? Response.json([row], { headers: { link: '<other>; rel="next"' } })
        : Response.json([{ ...row, id: 2 }]);
    }
    expect(endpoint).toBe(`${ghPull}/reviews`);
    const review = {
      ...row,
      state: "COMMENTED",
      submitted_at: "2025-12-01T00:00:00Z",
    };
    return Response.json([
      review,
      { ...review, id: 2, state: "PENDING" },
      { ...review, id: 3, body: "" },
    ]);
  });

  const comments = await readPullComments(
    gh,
    credentials,
    7,
    new AbortController().signal,
  );
  expect(comments.map((c) => c.id)).toEqual(["review:1", "issue:1", "issue:2"]);
  expect(comments[1]).toEqual({ id: "issue:1", author, createdAt, body });
});

it("cancels the discussion read before fetching reviews or returning a partial page", async () => {
  const controller = new AbortController();
  const spy = provider((endpoint) => {
    if (endpoint === ghPull) return Response.json({ number: 7 });
    controller.abort();
    throw new Error("transport interrupted");
  });
  await expect(
    readPullComments(gh, credentials, 7, controller.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(spy).toHaveBeenCalledTimes(2);
});

it("keeps GitLab general replies in the discussion, but never reclassifies an outdated diff thread", async () => {
  const note = {
    id: 10,
    type: null,
    author: { name: author },
    created_at: createdAt,
    body,
  };
  provider((endpoint) => {
    if (endpoint === glPull) return Response.json({ iid: 7 });
    expect(endpoint).toBe(`${glPull}/discussions`);
    return Response.json([
      {
        notes: [
          { ...note, resolvable: true, resolved: false },
          { ...note, type: "DiscussionNote", id: 11 },
        ],
      },
      { notes: [{ ...note, id: 15, resolvable: false, resolved: false }] },
      {
        notes: [
          { ...note, id: 12, type: "DiffNote" },
          { ...note, id: 13 },
        ],
      },
      { notes: [{ ...note, id: 14, system: true }] },
    ]);
  });
  expect(
    (
      await readPullComments(gl, credentials, 7, new AbortController().signal)
    ).map(({ id, parentId, status }) => [id, parentId, status]),
  ).toEqual([
    ["10", undefined, "open"],
    ["11", "10", "open"],
    ["15", undefined, undefined],
  ]);
});

it("reads general Azure threads without needing a diff iteration and excludes deleted, system and file comments", async () => {
  const note = {
    id: 1,
    commentType: "text",
    content: body,
    publishedDate: createdAt,
    author: { displayName: author },
  };
  provider((endpoint, params) => {
    if (endpoint === `${azRepo}/tool`) return Response.json({ id: repoId });
    if (endpoint === azPull)
      return Response.json({ pullRequestId: 7, repository: { id: repoId } });
    expect(endpoint).toBe(`${azPull}/threads`);
    expect(params.has("$iteration")).toBe(false);
    return Response.json({
      value: [
        {
          id: 1,
          threadContext: null,
          status: "fixed",
          comments: [
            note,
            { ...note, id: 2, parentCommentId: 1 },
            { ...note, id: 3, commentType: "system" },
            { ...note, id: 4, isDeleted: true },
          ],
        },
        { id: 2, threadContext: { filePath: "/doc.md" }, comments: [note] },
        { id: 3, isDeleted: true, comments: [note] },
        { id: 4, status: "closed", comments: [note] },
        { id: 5, status: "pending", comments: [note] },
        { id: 6, status: "unknown", comments: [note] },
      ],
    });
  });
  expect(
    (
      await readPullComments(az, credentials, 7, new AbortController().signal)
    ).map(({ id, parentId, status }) => [id, parentId, status]),
  ).toEqual([
    ["1:1", undefined, "resolved"],
    ["1:2", "1:1", "resolved"],
    ["4:1", undefined, "closed"],
    ["5:1", undefined, "open"],
    ["6:1", undefined, undefined],
  ]);
});
