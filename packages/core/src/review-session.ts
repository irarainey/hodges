import type {
  HumanConfirmedComment,
  PullRequest,
  PullRequestProvider,
} from "./pull-requests";

// The host resolves each request with a provider authorized for that operation.
export interface SourceControlAuthorization {
  requestRead(
    url: string,
  ): Promise<Pick<PullRequestProvider, "getPullRequest">>;
  requestComment(
    comment: HumanConfirmedComment,
  ): Promise<Pick<PullRequestProvider, "postReviewComment">>;
}

export class ReviewSession {
  private commentGrant?: ReturnType<
    SourceControlAuthorization["requestComment"]
  >;
  private readonly used = new Set<string>();

  private constructor(
    readonly pullRequest: PullRequest,
    private readonly url: string,
    private readonly authorization: SourceControlAuthorization,
  ) {}

  static async open(url: string, authorization: SourceControlAuthorization) {
    const reader = await authorization.requestRead(url);
    return new ReviewSession(
      await reader.getPullRequest(url),
      url,
      authorization,
    );
  }

  async send(comment: HumanConfirmedComment): Promise<void> {
    if (
      comment?.action !== "send-reviewed-edit" ||
      !comment.sendId ||
      comment.target.pullRequestUrl !== this.url ||
      !comment.body.trim() ||
      this.used.has(comment.sendId)
    ) {
      throw new Error("A fresh human confirmation for this PR is required.");
    }
    this.used.add(comment.sendId);
    this.commentGrant ??= this.authorization
      .requestComment(comment)
      .catch((error: unknown) => {
        this.commentGrant = undefined;
        throw error;
      });
    const writer = await this.commentGrant;
    await writer.postReviewComment(comment);
  }
}
