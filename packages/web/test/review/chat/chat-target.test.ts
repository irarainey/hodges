import { expect, it } from "vitest";
import {
  fileConversation,
  resumeConversation,
} from "../../../src/review/chat/chat-target";

it("resumes the last opened current chat, never an archived conversation or obsolete selection", () => {
  const threads = [
    {
      id: "archive",
      archived: true as const,
      label: "Lines",
      filePath: "a.ts",
      lineRevision: "now",
      updatedAt: 4,
    },
    {
      id: "old",
      label: "Lines",
      filePath: "a.ts",
      lineRevision: "previous",
      updatedAt: 3,
    },
    { id: "file", label: "File: a.ts", updatedAt: 2 },
    { id: "pull", label: "PR review", updatedAt: 1 },
  ];
  const ids = new Set(["pull", "file", "unanswered"]);
  expect(resumeConversation(threads, "pull", ids, "now")).toBe("pull");
  expect(resumeConversation(threads, "unanswered", ids, "now")).toBe(
    "unanswered",
  );
  expect(resumeConversation(threads, "archive", ids, "now")).toBe("file");
  expect(resumeConversation(threads, "old", new Set(), "now")).toBeUndefined();
  expect(fileConversation(threads, "a.ts", "file", "now")).toBe("file");
});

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
  expect(
    fileConversation(threads, "src/file.ts", "review", "new", "review"),
  ).toBe("review");
  expect(
    fileConversation(threads, "src/file.ts", "review", "new", "other"),
  ).toBe("lines");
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
