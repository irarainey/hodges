import { isPullRequestUrl } from "@workspace/core/repositories";
import MarkdownIt, { type Token } from "markdown-it";
import { defineComponent, h, type VNodeChild } from "vue";

const markdown = new MarkdownIt({ html: false, breaks: true });
const containers = new Set([
  "p",
  "blockquote",
  "ul",
  "ol",
  "li",
  "em",
  "strong",
  "s",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

function isFormatted(token: Token): boolean {
  if (token.type === "inline")
    return token.children?.some(isFormatted) ?? false;
  return !["paragraph_open", "paragraph_close", "text", "softbreak"].includes(
    token.type,
  );
}

// Only create known elements; provider text never becomes HTML or a resource URL.
function nodes(
  tokens: Token[],
  desktop: boolean,
  reflow: boolean,
): VNodeChild[] {
  const root: VNodeChild[] = [];
  const stack = [root];
  for (const token of tokens) {
    if (token.hidden) continue;
    const parent = stack[stack.length - 1];
    if (token.nesting === -1) {
      stack.pop();
    } else if (token.nesting === 1) {
      const children: VNodeChild[] = [];
      const href = String(token.attrGet("href") ?? "");
      if (
        token.tag === "a" &&
        /^https?:\/\//i.test(href) &&
        (!desktop || isPullRequestUrl(href))
      ) {
        parent.push(
          h(
            "a",
            { href, target: "_blank", rel: "noopener noreferrer" },
            children,
          ),
        );
      } else {
        parent.push(
          h(
            containers.has(token.tag) ? token.tag : "span",
            token.tag === "ol" ? { start: token.attrGet("start") } : null,
            children,
          ),
        );
      }
      stack.push(children);
    } else if (token.type === "inline") {
      for (const child of nodes(token.children ?? [], desktop, reflow))
        parent.push(child);
    } else if (token.type === "fence" || token.type === "code_block") {
      parent.push(h("pre", [h("code", token.content)]));
    } else if (token.type === "code_inline") {
      parent.push(h("code", token.content));
    } else if (token.type === "softbreak") {
      parent.push(reflow ? " " : h("br"));
    } else if (token.type === "hardbreak") {
      parent.push(h("br"));
    } else if (token.type === "hr") {
      parent.push(h("hr"));
    } else {
      parent.push(token.content);
    }
  }
  return root;
}

export default defineComponent({
  name: "MarkdownText",
  props: { text: { type: String, required: true }, reflow: Boolean },
  setup(props) {
    return () => {
      const tokens = markdown.parse(props.text, {});
      return props.reflow || tokens.some(isFormatted)
        ? h(
            "div",
            { class: "markdown-text markdown" },
            nodes(tokens, Boolean(globalThis.window?.desktopApi), props.reflow),
          )
        : h("p", { class: "markdown-text" }, props.text);
    };
  },
});
