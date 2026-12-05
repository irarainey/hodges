import { expect, it, onTestFinished, vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { HttpApiClient } from "../../../web/src/api/http";
import { createApp } from "../../src/app/app";
import { login, origin } from "../fixtures/repository";

it("reviews a GitLab MR, reopens its saved results and rechecks access before serving chat", async () => {
  const project = "https://gitlab.com/example/team/project";
  const root = "/api/v4/projects/example%2Fteam%2Fproject";
  const head = "b".repeat(40),
    base = "a".repeat(40);
  const commit = {
    id: head,
    message: "Change the timeout",
    parent_ids: [base],
    committed_date: "2026-03-16T08:18:00Z",
    stats: { additions: 1, deletions: 1, total: 2 },
  };
  const mr = {
    iid: 7,
    id: 123,
    project_id: 1,
    source_project_id: 1,
    target_project_id: 1,
    title: "Shorten the timeout",
    description: "Finish sooner.",
    sha: head,
    state: "opened",
    target_branch: "main",
    source_branch: "timeout",
    author: { id: 2, name: "Reader" },
    changes_count: "1",
    user_notes_count: 2,
    diff_refs: { base_sha: base, start_sha: base, head_sha: head },
  };
  let canReadCommit = true;
  const discussion = {
    id: 8,
    type: "DiffNote",
    system: false,
    position: {
      ...mr.diff_refs,
      position_type: "text",
      new_path: "timeout.ts",
      new_line: 1,
    },
    author: { name: "Private discussion author" },
    created_at: "2026-03-16T08:18:00Z",
    body: "Private discussion about the timeout.",
  };
  let discussionReads = 0;
  const general = {
    ...discussion,
    id: 9,
    type: null,
    position: null,
    author: { name: "Private general author" },
    body: "Private general feedback.",
  };
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe("https://gitlab.com");
      expect(init?.method).toBe("GET");
      expect(new Headers(init?.headers).get("PRIVATE-TOKEN")).toBe(
        "repository-fixture",
      );
      if (url.pathname === "/api/v4/user") return Response.json({ id: 2 });
      expect(url.pathname.startsWith(`${root}/`)).toBe(true);
      const path = url.pathname.slice(root.length);
      if (path === "/merge_requests") return Response.json([]);
      if (path === "/merge_requests/7") return Response.json(mr);
      if (path === "/merge_requests/7/discussions") {
        discussionReads++;
        return Response.json([{ notes: [discussion] }, { notes: [general] }]);
      }
      if (path === "/merge_requests/7/approvals")
        return Response.json({ approved_by: [{ user: { id: 2 } }] });
      if (path === "/merge_requests/7/commits") return Response.json([commit]);
      if (path === `/repository/commits/${head}`)
        return canReadCommit
          ? Response.json(commit)
          : new Response(null, { status: 403 });
      if (
        path === "/merge_requests/7/diffs" ||
        path === `/repository/commits/${head}/diff`
      )
        return Response.json([
          {
            old_path: "timeout.ts",
            new_path: "timeout.ts",
            diff: "@@ -1 +1 @@\n-const timeout = 5;\n+const timeout = 3;\n",
            renamed_file: false,
            new_file: false,
            deleted_file: false,
            too_large: false,
            collapsed: false,
          },
        ]);
      if (
        path === "/repository/files/timeout.ts/raw" &&
        url.searchParams.get("ref") === head
      )
        return new Response("const timeout = 3;\n");
      throw new Error(`Unexpected fixture request: ${path}`);
    });
  onTestFinished(() => fetcher.mockRestore());
  const report = {
    level: "ok" as const,
    scores: fixtureScores(0),
    summary: "Shortens the timeout.\n\nThe caller stops waiting sooner.",
  };
  const engine = {
    summariseFile: vi.fn(async () => ({ ...report, findings: [] })),
    summarisePull: vi.fn(async () => report),
    checkDescription: vi.fn(async () => ({
      verdict: "Clear" as const,
      explanation: {
        reason: "The wording matches the shorter wait.",
      },
    })),
    answerReview: vi.fn(async () => "It stops waiting after three seconds."),
    testConnection: vi.fn(),
    listReviewModels: vi.fn(),
  };
  const app = createApp(engine, { origin, byokUrls: [] });
  const cookie = await login(app);
  const client = new HttpApiClient(async (url, init) => {
    const headers = new Headers(init?.headers);
    headers.set("Cookie", cookie);
    return app.request(String(url), { ...init, headers });
  });
  const signal = new AbortController().signal;
  await client.connectRepository({
    url: `${project}.git`,
    auth: "token",
    token: "repository-fixture",
  });
  const opened = await client.getPullDetails(project, 7);
  expect(opened).toMatchObject({
    headCommit: head,
    approvedByMe: true,
    commentCount: 2,
    files: { items: [{ path: "timeout.ts" }] },
    commits: { items: [{ id: head }] },
  });
  const file = await client.getFileChange(project, 7, "timeout.ts", signal);
  expect.assert(file.kind === "patch");
  expect(discussionReads).toBe(0);
  expect.assert(opened.revision);
  expect(
    await client.getInlineComments(project, 7, opened.revision, signal),
  ).toMatchObject([
    { author: discussion.author.name, body: discussion.body, line: 1 },
  ]);
  const selection = {
    path: file.path,
    fingerprint: file.fingerprint,
  };
  expect(await client.getPullComments(project, 7, signal)).toEqual([
    {
      id: "9",
      author: general.author.name,
      body: general.body,
      createdAt: general.created_at,
    },
  ]);
  engine.summariseFile.mockImplementationOnce(async () => {
    mr.diff_refs.base_sha = "c".repeat(40);
    return { ...report, findings: [] };
  });
  await expect(
    client.summarisePull(project, 7, signal, selection),
  ).rejects.toThrow(/changed/i);
  mr.diff_refs.base_sha = base;
  const individual = await client.summarisePull(project, 7, signal, selection);
  expect(individual).toMatchObject({ level: "ok", reviewedHead: head });
  const review = await client.summarisePull(project, 7, signal);
  expect(review).toMatchObject({
    headCommit: head,
    coverage: { reviewed: 1 },
    descriptionCheck: { verdict: "Clear" },
  });
  expect.assert(review.chatId);
  expect(
    (
      await client.reviewChat(project, 7, {
        action: "ask",
        id: review.chatId,
        expectedTurns: 0,
        question: "What changed?",
      })
    ).thread?.turns,
  ).toHaveLength(1);
  expect(
    await client.summarisePull(project, 7, signal, { commit: head }),
  ).toMatchObject({ level: "ok" });
  expect((await client.getPullDetails(project, 7)).cached?.pull?.summary).toBe(
    report.summary,
  );
  expect(discussionReads).toBe(2);
  const modelInput = JSON.stringify([
    ...engine.summariseFile.mock.calls,
    ...engine.summarisePull.mock.calls,
    ...engine.checkDescription.mock.calls,
    ...engine.answerReview.mock.calls,
  ]);
  expect(modelInput).not.toContain(discussion.body);
  expect(modelInput).not.toContain(discussion.author.name);
  expect(modelInput).not.toContain(general.body);
  expect(modelInput).not.toContain(general.author.name);
  canReadCommit = false;
  await expect(
    client.reviewChat(project, 7, { action: "read", id: review.chatId }),
  ).rejects.toThrow();
  expect((await client.getPullDetails(project, 7)).cached).toBeUndefined();
  await client.removeRepository(project);
  await expect(client.getPullDetails(project, 7)).rejects.toThrow(/reconnect/i);
});
