import { expect, it } from "vitest";
import { fileConversation } from "../../../src/review/chat/chat-target";

it("reopens only the selected file's current review or line discussion", () => {
  const threads = [
    {
      id: "other",
      label: "Other",
      updatedAt: 4,
      lineRevision: "new",
      filePath: "src/other.ts",
    },
    {
      id: "old",
      label: "Old selection",
      updatedAt: 3,
      lineRevision: "old",
      filePath: "src/file.ts",
    },
    {
      id: "lines",
      label: "legacy.ts · Before 1",
      updatedAt: 2,
      lineRevision: "new",
      filePath: "src/file.ts",
    },
    { id: "review", label: "File: src/file.ts", updatedAt: 1 },
  ];
  expect(fileConversation(threads, "src/file.ts", "review", "new")).toBe(
    "lines",
  );
  expect(fileConversation(threads, "src/file.ts", "review", "next")).toBe(
    "review",
  );
  expect(
    fileConversation(threads, "legacy.ts", undefined, "new"),
  ).toBeUndefined();
  expect(fileConversation([], "new.ts", "fresh-review", "new")).toBe(
    "fresh-review",
  );
});
