import {
  descriptionMarkdown,
  imageSource,
} from "@workspace/core/description-markdown";
import {
  commitUrl,
  isRepositoryPageUrl,
  pullRequestUrl,
} from "@workspace/core/repositories";
import MarkdownIt, { type Token } from "markdown-it";
import {
  type ComputedRef,
  computed,
  defineComponent,
  h,
  type InjectionKey,
  inject,
  type PropType,
  type VNodeChild,
} from "vue";
import { requestTerms } from "../repository/provider-presentation";

interface References {
  repository: string;
  pulls: ReadonlySet<number>;
  commits: ReadonlySet<string>;
}
export const reviewReferences: InjectionKey<ComputedRef<References>> =
  Symbol("review references");

interface LinkContext extends References {
  pattern: RegExp;
  hashLength: number;
}

function linkedText(text: string, refs?: LinkContext): VNodeChild {
  if (!refs) return text;
  const parts: VNodeChild[] = [];
  let end = 0;
  for (const match of text.matchAll(refs.pattern)) {
    const [label, explicitPull, digits, hash] = match;
    let href: string | undefined;
    if (digits) {
      const number = Number(digits);
      if (
        Number.isSafeInteger(number) &&
        (explicitPull || refs.pulls.has(number))
      )
        href = pullRequestUrl(refs.repository, number);
    } else {
      const matches =
        hash.length === 64 || hash.length === refs.hashLength
          ? [hash]
          : [...refs.commits].filter((id) => id.startsWith(hash.toLowerCase()));
      if (matches.length === 1) href = commitUrl(refs.repository, matches[0]);
    }
    if (!href) continue;
    parts.push(
      text.slice(end, match.index),
      h(
        "a",
        {
          href,
          target: "_blank",
          rel: "noopener noreferrer",
          class: "text-primary underline",
        },
        label,
      ),
    );
    end = match.index + label.length;
  }
  return parts.length ? [...parts, text.slice(end)] : text;
}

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

// Only create known elements; the optional preview never uses a token as an img URL.
function nodes(
  tokens: Token[],
  desktop: boolean,
  reflow: boolean | "all",
  refs?: LinkContext,
  image?: (src: string, alt: string) => VNodeChild,
): VNodeChild[] {
  const root: VNodeChild[] = [];
  const stack = [root];
  let inLink = false;
  const afterLink: VNodeChild[] = [];
  for (const token of tokens) {
    if (token.hidden) continue;
    const parent = stack[stack.length - 1];
    if (token.nesting === -1) {
      if (token.tag === "a") inLink = false;
      stack.pop();
      if (token.tag === "a")
        stack[stack.length - 1].push(...afterLink.splice(0));
    } else if (token.nesting === 1) {
      if (token.tag === "a") inLink = true;
      const children: VNodeChild[] = [];
      const href = String(token.attrGet("href") ?? "");
      if (
        token.tag === "a" &&
        /^https?:\/\//i.test(href) &&
        (!desktop || isRepositoryPageUrl(href))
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
      for (const child of nodes(
        token.children ?? [],
        desktop,
        reflow,
        refs,
        image,
      ))
        parent.push(child);
    } else if (image && token.type === "image") {
      const source = imageSource(token);
      if (!source) {
        parent.push(token.content);
        continue;
      }
      const preview = image(source, token.content);
      if (inLink) {
        parent.push(token.content || "Image link");
        afterLink.push(preview);
      } else parent.push(preview);
    } else if (token.type === "fence" || token.type === "code_block") {
      parent.push(h("pre", [h("code", token.content)]));
    } else if (token.type === "code_inline") {
      parent.push(
        h("code", [
          !inLink && /^(?:[#!][1-9]\d*|[a-f0-9]{7,64})$/i.test(token.content)
            ? linkedText(token.content, refs)
            : token.content,
        ]),
      );
    } else if (token.type === "softbreak") {
      parent.push(reflow ? " " : h("br"));
    } else if (token.type === "hardbreak") {
      parent.push(reflow === "all" ? " " : h("br"));
    } else if (token.type === "hr") {
      parent.push(h("hr"));
    } else {
      parent.push(
        token.type === "text" && !inLink
          ? linkedText(token.content, refs)
          : token.content,
      );
    }
  }
  return root;
}

export default defineComponent({
  name: "MarkdownText",
  props: {
    text: { type: String, required: true },
    reflow: {
      type: [Boolean, String] as PropType<boolean | "all">,
      default: false,
    },
    plain: Boolean,
    inline: Boolean,
  },
  setup(props, { slots }) {
    const references = inject(reviewReferences, undefined);
    const refs = computed(() => {
      if (!references?.value) return;
      const { repository } = references.value;
      const pattern =
        requestTerms(repository).prefix === "!"
          ? /(?<![\w/#!-])(?:(?:(MR|merge request)\s+)?!([1-9]\d*)\b|([a-f0-9]{7,64})\b)/gi
          : /(?<![\w/#-])(?:(?:(PR|pull request)\s+)?#([1-9]\d*)\b|([a-f0-9]{7,40})\b)/gi;
      const hashLength = [...references.value.commits].some(
        (id) => id.length === 64,
      )
        ? 64
        : 40;
      return { ...references.value, pattern, hashLength };
    });
    return () => {
      if (props.plain) return h("p", [linkedText(props.text, refs?.value)]);
      const preview = slots.descriptionImage;
      const parser = preview ? descriptionMarkdown : markdown;
      const tokens = props.inline
        ? parser.parseInline(props.text, {})
        : parser.parse(props.text, {});
      const render = () =>
        nodes(
          tokens,
          Boolean(globalThis.window?.desktopApi),
          props.reflow,
          refs?.value,
          preview && ((src, alt) => preview({ src, alt })),
        );
      if (props.inline) return h("span", { class: "markdown" }, render());
      return props.reflow || tokens.some(isFormatted)
        ? h("div", { class: "markdown-text markdown" }, render())
        : h("p", { class: "markdown-text" }, [
            linkedText(props.text, refs?.value),
          ]);
    };
  },
});
