import type { activityLog } from "@workspace/core/activity-log";
import {
  generatePullDraft,
  getBranchHead,
  getBranchTarget,
  listBranches,
  openBranchComparison,
  reviewBranch,
  reviewBranchFile,
} from "@workspace/core/branches";
import type {
  BranchComparison,
  BranchHead,
  BranchPage,
  BranchReview,
  BranchTargetTip,
  CachedFileReport,
  PullDraft,
  ReviewProgress,
} from "@workspace/core/contracts";
import { RepositoryError } from "@workspace/core/repositories";
import { channels } from "../ipc/channels";
import {
  type DesktopRequests,
  isRequestId,
  type RegisterRepositoryHandler,
  withActiveReview,
  withDisplayRead,
} from "../ipc/requests";
import type { ReviewEngine } from "../review/handlers";
import type { RepositorySession } from "./session";

export function registerBranchHandlers(
  handle: RegisterRepositoryHandler,
  session: RepositorySession,
  engine: ReviewEngine,
  requests: DesktopRequests,
  activity?: ReturnType<typeof activityLog>,
) {
  function run(
    action:
      | "list"
      | "head"
      | "target"
      | "compare"
      | "review"
      | "file"
      | "draft",
  ): Parameters<RegisterRepositoryHandler>[2] {
    return async (input, sendProgress) => {
      if (
        !input ||
        typeof input !== "object" ||
        !("id" in input) ||
        !isRequestId(input.id)
      )
        throw new RepositoryError("Invalid branch request.");
      const id = input.id;
      const request =
        action === "review" || action === "file" || action === "draft"
          ? withActiveReview
          : withDisplayRead;
      return request(requests, id, async (cancel) => {
        const {
          grant,
          credentials,
          signal: lifetime,
        } = await session.savedRepository(input);
        const signal = AbortSignal.any([lifetime, cancel]);
        signal.throwIfAborted();
        const branch = "branch" in input ? input.branch : undefined;
        const targetBranch = session.targetBranch(grant.url);
        const profile = () => ({
          targetBranch,
          chats: engine.answerReview ? session.reviewChats() : undefined,
          store: session.reviews.sourceStore,
          model: "model" in input ? input.model : undefined,
          length: "length" in input ? input.length : undefined,
          guidance: session.reviewGuidance(grant.url),
        });
        let result:
          | PullDraft
          | BranchHead
          | BranchTargetTip
          | BranchPage
          | BranchComparison
          | BranchReview
          | CachedFileReport;
        if (action === "list") {
          result = await listBranches(
            grant,
            credentials,
            "page" in input ? input.page : undefined,
            signal,
            targetBranch,
          );
        } else if (action === "target") {
          result = await getBranchTarget(
            grant,
            credentials,
            signal,
            targetBranch,
          );
        } else if (action === "head") {
          result = await getBranchHead(
            grant,
            credentials,
            branch,
            signal,
            targetBranch,
            session.reviews.sourceStore,
          );
        } else if (action === "compare") {
          result = await openBranchComparison(
            grant,
            credentials,
            branch,
            signal,
            profile(),
          );
        } else {
          const stream = "stream" in input ? input.stream : undefined;
          if (stream !== undefined && typeof stream !== "boolean")
            throw new RepositoryError("Invalid review progress request.");
          const common = {
            ...profile(),
            activity,
            grant,
            credentials,
            branch,
            revision: "revision" in input ? input.revision : undefined,
            signal,
            slots: session.slots,
            progress: stream
              ? (event: ReviewProgress) => {
                  if (!signal.aborted) sendProgress(id, event);
                }
              : undefined,
          };
          if (action === "draft") {
            result = await generatePullDraft(engine, common);
          } else if (action === "file") {
            result = await reviewBranchFile(engine, {
              ...common,
              path: "path" in input ? input.path : undefined,
            });
          } else {
            const overviewOnly =
              "overviewOnly" in input ? input.overviewOnly : undefined;
            if (overviewOnly !== undefined && overviewOnly !== true)
              throw new RepositoryError(
                "Invalid overview-only review request.",
              );
            result = await reviewBranch(engine, {
              ...common,
              checkpoints: session.reviews.checkpoints,
              overviewOnly,
            });
          }
        }
        signal.throwIfAborted();
        return result;
      });
    };
  }
  handle(channels.listBranches, "Could not load branches.", run("list"));
  handle(
    channels.getBranchTarget,
    "Could not check the comparison target.",
    run("target"),
  );
  handle(
    channels.getBranchHead,
    "Could not check the branch tip.",
    run("head"),
  );
  handle(
    channels.getBranchComparison,
    "Could not load the branch comparison.",
    run("compare"),
  );
  handle(
    channels.generatePullDraft,
    "Could not generate the title and description.",
    run("draft"),
  );
  handle(
    channels.reviewBranch,
    "Could not generate the branch review.",
    run("review"),
  );
  handle(
    channels.reviewBranchFile,
    "Could not generate the branch file review.",
    run("file"),
  );
}
