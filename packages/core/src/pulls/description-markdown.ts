import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import MarkdownIt, { type Token } from "markdown-it";
import type { PullComment } from "../contracts/inline-comments";

export const descriptionMarkdown = new MarkdownIt({
  html: false,
  breaks: true,
});
export const descriptionImageByteLimit = 5 * 1024 * 1024;

// GitHub also pastes screenshots as <img> tags. Recognise that one inline
// token, never render HTML or carry over event handlers, style or srcset.
descriptionMarkdown.inline.ruler.before(
  "html_inline",
  "description_image",
  (state, silent) => {
    const start = state.pos;
    if (!/^<img\s/i.test(state.src.slice(start, start + 5))) return false;
    const attrs =
      /\s+([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gy;
    let end = start + 4;
    let src = "",
      alt = "";
    for (;;) {
      attrs.lastIndex = end;
      const match = attrs.exec(state.src);
      if (!match) break;
      const name = match[1].toLowerCase();
      const value = match[2] ?? match[3] ?? match[4] ?? "";
      if (name === "src") src = state.md.utils.unescapeAll(value);
      if (name === "alt") alt = state.md.utils.unescapeAll(value);
      end = attrs.lastIndex;
    }
    const close = /^\s*\/?>/.exec(state.src.slice(end));
    if (!src || !close || end + close[0].length > state.posMax) return false;
    if (!silent) {
      const token = state.push("image", "img", 0);
      token.attrSet("src", src);
      token.content = alt;
    }
    state.pos = end + close[0].length;
    return true;
  },
);

export function descriptionImageKey(src: string) {
  return bytesToHex(sha256(new TextEncoder().encode(src)));
}

export function pullImageKey(src: string, comment?: PullComment) {
  const hash = descriptionImageKey(src);
  return comment
    ? `${"path" in comment ? "file" : "discussion"}/${comment.id}/${hash}`
    : hash;
}

export function descriptionImageSources(text: string) {
  const sources = new Map<string, string>();
  for (const block of descriptionMarkdown.parse(text, {}))
    for (const token of block.children ?? []) {
      const src = imageSource(token);
      if (src) sources.set(descriptionImageKey(src), src);
    }
  return sources;
}

export function imageSource(token: Token) {
  const src = token.type === "image" && token.attrGet("src");
  return typeof src === "string" && src ? src : undefined;
}

export function checkDescriptionImage(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length >
      4 * Math.ceil(descriptionImageByteLimit / 3) +
        "data:image/jpeg;base64,".length ||
    !/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(
      value,
    )
  )
    throw new Error("Invalid description image.");
  return value;
}

export function isDescriptionPreviewTag(tag: unknown): tag is string {
  return (
    typeof tag === "string" &&
    /^W\/"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}"$/u.test(tag)
  );
}
