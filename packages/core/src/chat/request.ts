import { branchName } from "../branches/name";
import {
  isReviewChatId,
  maxResumeIds,
  type ReviewChatRequest,
} from "../contracts/chat";
import { validatePullNumber } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import { validateReviewModel } from "../review/models/policy";
import { isLineSelection } from "./line-explanation";

export function reviewChatTarget(
  pull: unknown,
  branch: unknown,
): { number: number } | { branch: string } {
  if ((pull === undefined) === (branch === undefined))
    throw new RepositoryError(
      "Select one branch or pull request for review chat.",
    );
  return branch === undefined
    ? { number: validatePullNumber(pull) }
    : { branch: branchName(branch) };
}

export function request(input: unknown): ReviewChatRequest {
  if (input && typeof input === "object" && "action" in input) {
    if (input.action === "list") return { action: "list" };
    if (input.action === "resume") {
      const { ids, revision, file } = input as Record<string, unknown>;
      if (
        !Array.isArray(ids) ||
        ids.length > maxResumeIds ||
        !ids.every(isReviewChatId) ||
        (revision !== undefined &&
          (typeof revision !== "string" || revision.length > 512)) ||
        (file !== undefined &&
          (typeof file !== "string" ||
            !file ||
            file.length > 4096 ||
            file.includes("\0") ||
            ids.length > 1))
      )
        throw new RepositoryError("Invalid conversation selection.");
      return { action: "resume", ids, revision, file };
    }
    if (input.action === "lines") {
      if (!("selection" in input) || !isLineSelection(input.selection))
        throw new RepositoryError(
          "Select a valid range in a reviewable text diff.",
        );
      return {
        action: "lines",
        selection: input.selection,
        model: validateReviewModel("model" in input ? input.model : undefined),
      };
    }
    if ("id" in input && isReviewChatId(input.id)) {
      if (input.action === "read" || input.action === "deleteArchive")
        return { action: input.action, id: input.id };
      const stamp =
        "expectedUpdatedAt" in input ? input.expectedUpdatedAt : undefined;
      if (
        stamp !== undefined &&
        (typeof stamp !== "number" || !Number.isSafeInteger(stamp) || stamp < 0)
      )
        throw new RepositoryError("Invalid conversation timestamp.");
      if (stamp !== undefined) {
        if (input.action === "restart" || input.action === "deleteHistory")
          return {
            action: input.action,
            id: input.id,
            expectedUpdatedAt: stamp,
          };
        // Existing hosted clients use the original file-chat action.
        if (input.action === "nameConversation" || input.action === "nameFile")
          return {
            action: "nameConversation",
            id: input.id,
            expectedUpdatedAt: stamp,
          };
      }
      if (
        input.action === "ask" &&
        "question" in input &&
        typeof input.question === "string" &&
        input.question.trim() &&
        input.question.length <= 2000 &&
        "expectedTurns" in input &&
        typeof input.expectedTurns === "number" &&
        Number.isSafeInteger(input.expectedTurns) &&
        input.expectedTurns >= 0
      )
        return {
          action: "ask",
          id: input.id,
          question: input.question.trim(),
          expectedTurns: input.expectedTurns,
          ...(stamp !== undefined && { expectedUpdatedAt: stamp }),
        };
    }
  }
  throw new RepositoryError(
    "Invalid review chat request. Questions must be between 1 and 2,000 characters.",
  );
}
