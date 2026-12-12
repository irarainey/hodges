import { ReviewFormatError } from "./errors";

export function parseData(content: string): Record<string, unknown> {
  const text = content.trim();
  const block =
    /^(`{3,}|~{3,})[ \t]*(?:json[ \t]*)?\r?\n(.*)\r?\n[ \t]*(`{3,}|~{3,})$/isu.exec(
      text,
    );
  const json = block?.[3].startsWith(block[1])
    ? block[2]
    : (/^(`+)[ \t]*(\{.*\})[ \t]*\1$/u.exec(text)?.[2] ?? text);
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new ReviewFormatError(
      "Return one valid JSON object without surrounding text.",
      "invalid-json",
    );
  }
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new ReviewFormatError("Return one JSON object.", "invalid-fields");
  return { ...data };
}
