import { isInlineComments } from "@workspace/core/contracts";
import {
  readInlineComments,
  readPullComments,
} from "@workspace/core/inline-comments";
import { expect, it, onTestFinished, vi } from "vitest";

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
) {
  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      expect(init?.method).toBe("GET");
      expect(init?.redirect).toBe("error");
      const url = new URL(String(input));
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
  const spy = provider((endpoint, params) => {
    if (endpoint === ghPull) return Response.json(pull);
    expect(endpoint).toBe(`${ghPull}/comments`);
    if (params.get("page") === "1") {
      return Response.json(
        [
          note,
          { ...note, id: 2, line: null, original_line: 9, position: null },
          { ...note, id: 3, subject_type: "file", position: null, line: null },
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
  });
  const comments = await readInlineComments(gh, credentials, 7, revision);
  expect(comments).toEqual([
    { ...display, id: "1" },
    { path, author, createdAt, body, id: "3" },
    { ...display, id: "4", side: "old", line: 17 },
    { ...display, id: "7", parentId: "1", body: "reply" },
  ]);
  expect(isInlineComments(comments)).toBe(true);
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
            note,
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
    { ...display, id: "21", side: "old", line: 2 },
    {
      ...display,
      id: "22",
      parentId: "21",
      side: "old",
      line: 2,
      body: "reply",
    },
    { ...display, id: "25" },
    { path, author, createdAt, body, id: "28" },
  ]);
});

function azureProvider(threads: (params: URLSearchParams) => Response) {
  return provider((endpoint, params) => {
    expect(params.get("api-version")).toBe("7.1");
    if (endpoint === `${azRepo}/tool`) return Response.json({ id: repoId });
    if (endpoint === azPull)
      return Response.json({ pullRequestId: 7, repository: { id: repoId } });
    if (endpoint === `${azPull}/iterations`)
      return Response.json({
        value: [
          {
            id: 3,
            sourceRefCommit: { commitId: head },
            commonRefCommit: { commitId: base },
          },
        ],
      });
    expect(endpoint).toBe(`${azPull}/threads`);
    expect(params.get("$iteration")).toBe("3");
    expect(params.get("$baseIteration")).toBe("3");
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
          { ...thread, id: 37, threadContext: { filePath: "/renamed.ts" } },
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
        ],
      },
      { headers: { "x-ms-continuationtoken": token } },
    );
  });
  expect(await readInlineComments(az, credentials, 7, revision)).toEqual([
    { ...display, id: "30:1", path: "/renamed.ts" },
    { ...display, id: "30:2", parentId: "30:1", path: "/renamed.ts" },
    { id: "37:1", path: "/renamed.ts", author, createdAt, body },
    { id: "38:1", path: "renamed.ts", author, createdAt, body },
    { ...display, id: "41:1", path: "/renamed.ts" },
    { ...display, id: "32:1", path: "/old.ts", side: "old", line: 2 },
  ]);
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
      { notes: [note, { ...note, type: "DiscussionNote", id: 11 }] },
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
    ).map(({ id, parentId }) => [id, parentId]),
  ).toEqual([
    ["10", undefined],
    ["11", "10"],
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
          comments: [
            note,
            { ...note, id: 2, parentCommentId: 1 },
            { ...note, id: 3, commentType: "system" },
            { ...note, id: 4, isDeleted: true },
          ],
        },
        { id: 2, threadContext: { filePath: "/doc.md" }, comments: [note] },
        { id: 3, isDeleted: true, comments: [note] },
      ],
    });
  });
  expect(
    (
      await readPullComments(az, credentials, 7, new AbortController().signal)
    ).map(({ id, parentId }) => [id, parentId]),
  ).toEqual([
    ["1:1", undefined],
    ["1:2", "1:1"],
  ]);
});
