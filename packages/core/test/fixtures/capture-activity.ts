import type { ActivityRecord, activityLog } from "@workspace/core/activity-log";
import { onTestFinished } from "vitest";

export function captureActivity(logger: ReturnType<typeof activityLog>) {
  const records: ActivityRecord[] = [];
  const previous = logger.setSink((record) => records.push(record));
  onTestFinished(() => {
    logger.setSink(previous);
  });
  return records;
}
