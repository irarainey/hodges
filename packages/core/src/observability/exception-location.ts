// Only these shipped filenames and a numeric line can leave the host. A stack
// may also contain provider text, absolute install paths and repository files.
const sourceFiles = [
  "packages/core/src/auth/github-login.ts",
  "packages/core/src/branches/comparison.ts",
  "packages/core/src/branches/name.ts",
  "packages/core/src/branches/review.ts",
  "packages/core/src/cache/sqlite-store.ts",
  "packages/core/src/chat/review-chats.ts",
  "packages/core/src/copilot/chat-answer.ts",
  "packages/core/src/copilot/file-assessment.ts",
  "packages/core/src/copilot/runtime.ts",
  "packages/core/src/copilot/service.ts",
  "packages/core/src/copilot/session.ts",
  "packages/core/src/copilot/setup.ts",
  "packages/core/src/diff/file-contents.ts",
  "packages/core/src/repository/provider-http.ts",
  "packages/core/src/repository/rate-limit.ts",
  "packages/core/src/repository/reader.ts",
  "packages/core/src/review/selection.ts",
  "packages/core/src/review/reports/json.ts",
  "packages/core/src/review/reports/narrative.ts",
  "packages/core/src/review/reports/overview-opening.ts",
  "packages/core/src/review/reports/parse.ts",
  "packages/core/src/review/models/retries.ts",
  "packages/core/src/review/models/rubberduck.ts",
  "packages/core/src/review/overview/assessment.ts",
  "packages/core/src/review/overview/description.ts",
  "packages/core/src/review/overview/groups.ts",
  "packages/core/src/pulls/context.ts",
  "packages/core/src/pulls/snapshots/display-metadata.ts",
];

const here = import.meta.url;
const source = "packages/core/src/observability/exception-location.ts";
const bundle = "runtime/main.mjs";
const files =
  here.startsWith("file:") && here.endsWith(`/${source}`)
    ? sourceFiles.map((label) => ({
        label,
        url: here.slice(0, -source.length) + label,
      }))
    : here.startsWith("file:") && here.endsWith(`/${bundle}`)
      ? [{ label: bundle, url: here }]
      : [];
const locations = files.map(({ label, url }) => ({
  label,
  paths: [
    url,
    decodeURIComponent(new URL(url).pathname).replace(
      /^\/(?=[A-Za-z]:\/)/u,
      "",
    ),
  ],
}));

export function exceptionLocation(error: Error): {
  raisedAt?: string;
  observedAt?: string;
} {
  // Skip the entire header, not just its first line: an error message can
  // contain newlines followed by text that looks exactly like a stack frame.
  try {
    const stack = error.stack;
    const header = `${error.name}${error.message ? `: ${error.message}` : ""}\n`;
    if (typeof stack !== "string" || !stack.startsWith(header)) return {};
    const frames = stack
      .slice(header.length, header.length + 16_384)
      .split("\n", 16);
    for (const [index, frame] of frames.entries()) {
      if (!/^\s+at /.test(frame)) continue;
      const location = /:([1-9]\d{0,6}):\d{1,7}\)?\s*$/u.exec(frame);
      if (!location) continue;
      const path = frame
        .slice(0, location.index)
        .trimStart()
        .slice(3)
        .replaceAll("\\", "/");
      const file = locations.find(({ paths }) =>
        paths.some(
          (p) => path === p || path === `async ${p}` || path.endsWith(`(${p}`),
        ),
      );
      if (file) {
        const label = `${file.label}:${Number(location[1])}`;
        return index === 0 ? { raisedAt: label } : { observedAt: label };
      }
    }
  } catch {
    // Stack formatting is runtime-specific and may itself throw.
  }
  return {};
}
