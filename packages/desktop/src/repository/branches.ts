import {
  getBranchComparison,
  listBranches,
  reviewBranch,
} from "@workspace/core/branches";
import type {
  BranchComparison,
  BranchPage,
  BranchReview,
} from "@workspace/core/contracts";
import { RepositoryError } from "@workspace/core/repositories";
import { channels } from "../ipc/channels";
import {
  type DesktopRequests,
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
) {
  function run(action: "list" | "compare" | "review") {
    return async (input: unknown) => {
      if (!input || typeof input !== "object" || !("id" in input))
        throw new RepositoryError("Invalid branch request.");
      const request = action === "review" ? withActiveReview : withDisplayRead;
      return request(requests, input.id, async (cancel) => {
        const {
          grant,
          credentials,
          signal: lifetime,
        } = await session.savedRepository(input);
        const signal = AbortSignal.any([lifetime, cancel]);
        signal.throwIfAborted();
        const branch = "branch" in input ? input.branch : undefined;
        let result: BranchPage | BranchComparison | BranchReview;
        if (action === "list") {
          result = await listBranches(
            grant,
            credentials,
            "page" in input ? input.page : undefined,
            signal,
          );
        } else if (action === "compare") {
          result = await getBranchComparison(
            grant,
            credentials,
            branch,
            signal,
          );
        } else {
          result = await reviewBranch(engine, {
            grant,
            credentials,
            branch,
            revision: "revision" in input ? input.revision : undefined,
            signal,
            slots: session.slots,
            guidance: session.reviewGuidance(),
            model: "model" in input ? input.model : undefined,
            length: "length" in input ? input.length : undefined,
          });
        }
        signal.throwIfAborted();
        return result;
      });
    };
  }
  handle(channels.listBranches, "Could not load branches.", run("list"));
  handle(
    channels.getBranchComparison,
    "Could not load the branch comparison.",
    run("compare"),
  );
  handle(
    channels.reviewBranch,
    "Could not generate the branch review.",
    run("review"),
  );
}
