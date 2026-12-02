import {
  BookOpen,
  Braces,
  CodeXml,
  Database,
  File,
  FileArchive,
  FileCode,
  FileCog,
  FileImage,
  FileLock,
  FileSpreadsheet,
  FileText,
  Palette,
  Terminal,
} from "@lucide/vue";
import { h } from "vue";

const types: [RegExp, string, string | typeof File][] = [
  [/\.(?:tsx?|[cm]ts)$/, "TypeScript", "TS"],
  [/\.py[iw]?$/, "Python", "Py"],
  [/\.(?:mdx?|markdown)$/, "Markdown", BookOpen],
  [/\.(?:jsx?|[cm]js)$/, "JavaScript", "JS"],
  [/\.vue$/, "Vue", "V"],
  [/(?:\.lockb?|^package-lock\.json|^pnpm-lock\.yaml)$/, "Lockfile", FileLock],
  [/\.(?:jsonc?|jsonl)$/, "JSON", Braces],
  [/\.(?:css|scss|sass|less)$/, "Stylesheet", Palette],
  [/\.(?:html?|xml|svelte)$/, "Markup", CodeXml],
  [/\.(?:png|jpe?g|gif|webp|svg|ico|avif|bmp)$/, "Image", FileImage],
  [/\.(?:sh|bash|zsh|ps1|cmd|bat)$/, "Shell script", Terminal],
  [/\.sql$/, "SQL", Database],
  [/\.(?:csv|tsv|xlsx?)$/, "Spreadsheet", FileSpreadsheet],
  [/\.(?:zip|tar|gz|bz2|xz|7z)$/, "Archive", FileArchive],
  [
    /^(?:dockerfile(?:\..*)?|makefile|\.gitignore|\.editorconfig|\.env(?:\..*)?)$|\.(?:ya?ml|toml|ini|conf)$/,
    "Configuration",
    FileCog,
  ],
  [/\.(?:txt|rst|pdf|docx?)$/, "Document", FileText],
  [/\.(?:c|h|cpp|hpp|cs|go|rs|java|kt|rb|php|swift)$/, "Source code", FileCode],
];

export default function FileTypeIcon({ path }: { path: string }) {
  const name = path.split(/[/\\]/).pop()?.toLowerCase() ?? "";
  const type = types.find(([pattern]) => pattern.test(name));
  const glyph = type?.[2] ?? File;
  return h(
    "span",
    {
      title: type?.[1] ?? "File",
      class: "inline-flex size-4 shrink-0 items-center justify-center",
      "aria-hidden": "true",
    },
    typeof glyph === "string"
      ? h(
          "span",
          {
            class:
              "grid size-full place-items-center rounded-[3px] border border-current font-mono text-[10px] leading-none font-bold text-primary",
          },
          glyph,
        )
      : h(glyph),
  );
}
