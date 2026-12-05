import { isInlineComments, isPullComments } from "@workspace/core/contracts";

export function checkInlineComments(value: unknown) {
  if (!isInlineComments(value))
    throw new Error("Hodges couldn't read the file comments it received.");
  return value;
}

export function checkPullComments(value: unknown) {
  if (!isPullComments(value))
    throw new Error("Hodges couldn't read the discussion it received.");
  return value;
}
