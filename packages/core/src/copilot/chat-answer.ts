export function chatAnswer(onText?: (delta: string) => void) {
  const header = /^\s*IN_SCOPE[ \t]*\r?\n/;
  let prefix = "";
  let allowed = false;
  let emitted = 0;
  return {
    onText:
      onText &&
      ((chunk: string) => {
        // SDK deltas may split the scope line anywhere. Never forward the
        // marker, unclassified output, or an out-of-scope answer.
        if (!allowed) {
          if (prefix.length > 64) return;
          prefix += chunk;
          const match = header.exec(prefix);
          if (!match) return;
          chunk = prefix.slice(match[0].length);
          prefix = "";
          allowed = true;
        }
        emitted += chunk.length;
        if (chunk && emitted <= 4000) onText(chunk);
      }),
    result: (content: string) => {
      if (/^OUT_OF_SCOPE(?:\r?\n|$)/.test(content.trim()))
        return "I can help with software engineering questions, whether they're about this change or a different topic.";
      const match = header.exec(content);
      const answer = match && content.slice(match[0].length);
      if (answer && answer.length <= 4000 && answer.trim()) {
        if (onText && answer.length > emitted) onText(answer.slice(emitted));
        return answer.trim();
      }
      throw new Error("The model returned an invalid chat response.");
    },
  };
}
