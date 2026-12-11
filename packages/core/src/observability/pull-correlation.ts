import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import { parseRepository, validatePullNumber } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import type { Activity } from "./diagnostic-record";

const pullActions = new Set<Activity>([
  "getOpenPull",
  "getPullDetails",
  "getFileChange",
  "getDescriptionImage",
  "getInlineComments",
  "getPullComments",
  "getCommitFiles",
  "toggleCommitFiles",
  "summarisePull",
  "reviewFile",
  "reviewCommit",
  "reviewOverview",
  "reviewChat",
  "restartConversation",
  "nameFileConversation",
  "deleteArchive",
  "checkDescription",
  "queueManualPull",
  "queueAutomaticPull",
  "queueManualFile",
  "queueAutomaticFile",
  "queueCommit",
  "toggleFileGroup",
  "toggleWalkthrough",
  "inspectWalkthroughStep",
  "renderExtendedDiff",
  "renderSplitDiff",
  "prepareFileLink",
  "handOffLink",
]);

export function isPullActivity(action: Activity) {
  return pullActions.has(action);
}

// Intermediate matching key for the host, never the ID printed in the log.
export function pullDiagnosticKey(
  action: Activity,
  url: unknown,
  number: unknown,
) {
  if (!isPullActivity(action)) return;
  let identity: string;
  try {
    identity = JSON.stringify([
      parseRepository(url).url,
      validatePullNumber(number),
    ]);
  } catch (error) {
    if (error instanceof RepositoryError) return;
    throw error;
  }
  return bytesToHex(sha256(new TextEncoder().encode(identity)));
}

export function isPullDiagnosticKey(key: unknown): key is string {
  return (
    typeof key === "string" && key.length === 64 && /^[0-9a-f]+$/.test(key)
  );
}
