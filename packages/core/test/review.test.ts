import { describe, expect, it, vi } from "vitest";
import { CopilotService } from "../src/copilot";
import { parsePullReport, reviewEvidence } from "../src/pull-report";
import {
  AzureDevOpsProvider,
  type CommentTarget,
  GitHubProvider,
  type HumanConfirmedComment,
  type RiskAssessment,
} from "../src/pull-requests";
import { ReviewSession } from "../src/review-session";

const target: CommentTarget = {
  pullRequestUrl: "https://example.test/project/pull/12",
  commit: "revision",
  path: "store.ts",
  side: "right",
  line: 14,
};
const assessment: RiskAssessment = {
  level: "risky",
  confidence: 0.8,
  reasons: [
    "Concurrent updates can overwrite this value.",
    "Retries are unbounded.",
  ],
};

// Stand in for a Send captured from the editor, not an application token factory.
function sent(body: string, location = target) {
  return {
    action: "send-reviewed-edit",
    sendId: crypto.randomUUID(),
    target: location,
    body,
  } as HumanConfirmedComment;
}

function setup() {
  const reader = {
    getPullRequest: vi.fn(async () => ({
      id: "12",
      title: "Update",
      files: [],
    })),
  };
  const writer = {
    postReviewComment: vi.fn(async (_comment: HumanConfirmedComment) => {}),
  };
  const authorization = {
    requestRead: vi.fn(async () => reader),
    requestComment: vi.fn(async (_comment: HumanConfirmedComment) => writer),
  };
  return { authorization, writer };
}

describe("drafting and review authority", () => {
  it("bounds evidence, discloses omissions and never defaults an invalid response to low risk", () => {
    const evidence = reviewEvidence({
      title: "Change",
      description: "x".repeat(10_000),
      commits: { items: [], truncated: false },
      files: {
        items: Array.from({ length: 61 }, (_, i) => ({
          path: `file-${i}`,
          status: "added",
        })),
        truncated: false,
      },
    });
    expect(evidence.partial).toBe(true);
    expect(evidence.files).toHaveLength(60);
    expect(evidence.description.length).toBeLessThan(3500);
    for (const value of [
      { level: "low", summary: "Change", rationale: " " },
      { level: "approved", summary: "Looks good", rationale: "Routine" },
    ]) {
      expect(() => parsePullReport(JSON.stringify(value))).toThrow();
    }
    const report = {
      level: "unrated",
      summary: "The PR changes configuration.",
      rationale: "No description or change intent was supplied.",
    };
    expect(parsePullReport(JSON.stringify(report))).toEqual(report);
  });
  it("produces at most one grounded draft and none by default for low risk", async () => {
    const engine = new CopilotService();
    expect(
      await engine.draftComment(target, { ...assessment, level: "low" }),
    ).toBeNull();
    expect(
      await engine.draftComment(target, { ...assessment, reasons: [] }),
    ).toBeNull();
    expect(await engine.draftComment(target, assessment)).toEqual({
      target,
      body: expect.stringContaining(assessment.reasons[0]),
      severity: "consider",
      confidence: assessment.confidence,
      rationale: assessment.reasons[0],
    });
  });

  it("requests read access first; drafts and confirmations for another PR cannot escalate it", async () => {
    const { authorization } = setup();
    const session = await ReviewSession.open(
      target.pullRequestUrl,
      authorization,
    );
    expect(authorization.requestRead).toHaveBeenCalledWith(
      target.pullRequestUrl,
    );
    const draft = await new CopilotService().draftComment(target, assessment);
    if (!draft) throw new Error("Expected a risky draft");
    // @ts-expect-error A draft is not a human confirmation.
    await expect(session.send(draft)).rejects.toThrow("confirmation");
    await expect(
      session.send(sent("Edited", { ...target, pullRequestUrl: "another PR" })),
    ).rejects.toThrow("confirmation");
    expect(authorization.requestComment).not.toHaveBeenCalled();
  });

  it("reuses the comment grant but never a Send, even after denial", async () => {
    const { authorization, writer } = setup();
    const session = await ReviewSession.open(
      target.pullRequestUrl,
      authorization,
    );
    authorization.requestComment.mockRejectedValueOnce(
      new Error("Access declined"),
    );
    const declined = sent("Please guard concurrent writes.");
    await expect(session.send(declined)).rejects.toThrow("Access declined");
    await expect(session.send(declined)).rejects.toThrow("confirmation");
    expect(writer.postReviewComment).not.toHaveBeenCalled();
    const first = sent("Please serialize writes.");
    await session.send(first);
    await expect(
      // @ts-expect-error A copy is not a new UI confirmation, even if its text changes.
      session.send({ ...first, body: "Different text" }),
    ).rejects.toThrow("confirmation");
    const second = sent("Please bound the retry count.");
    await session.send(second);
    expect(authorization.requestComment.mock.calls).toEqual([
      [declined],
      [first],
    ]);
    expect(writer.postReviewComment.mock.calls).toEqual([[first], [second]]);
  });

  it.each([new GitHubProvider(), new AzureDevOpsProvider()])(
    "leaves the provider write unimplemented even for a confirmed edit",
    async (provider) => {
      await expect(provider.postReviewComment(sent("Edited"))).rejects.toThrow(
        /^not implemented$/,
      );
    },
  );
});
