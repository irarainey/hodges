import type { InlineComment } from "@workspace/core/contracts";

export const pullComment = {
  id: "987632",
  author: "private-author",
  createdAt: "2026-01-02T03:04:05Z",
  body: "private-comment-body",
};

export const inlineCommentRevision = JSON.stringify([
  "b".repeat(40),
  "a".repeat(40),
]);

export const inlineComment: InlineComment = {
  ...pullComment,
  path: "src/private-file.ts",
  line: 42,
  side: "old",
};
