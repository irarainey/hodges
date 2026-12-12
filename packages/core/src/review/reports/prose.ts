// Catch code-shaped output even when a model puts it inside a valid review
// field. Identifiers remain useful in prose.
export function reviewProseRule(text: string) {
  if (/```|~~~/u.test(text)) return "code-fence";
  if (/<script\b/iu.test(text)) return "script-tag";
  if (/^\s*(?:diff --git |@@ )/im.test(text)) return "diff-marker";
  if (/^\s*(?:#!|\$ )/m.test(text)) return "shell-marker";
  if ((text.match(/`/g)?.length ?? 0) % 2 !== 0) return "unbalanced-backticks";
  for (const [, span] of text.matchAll(/`([^`\n]*)`/g)) {
    if (
      !/^[\w.$#:/\\@-]+(?:\(\))?$/u.test(span) &&
      !/^[A-Za-z_]\w*<[A-Za-z_]\w*>$/u.test(span)
    )
      return "invalid-inline-identifier";
  }
  const declaration =
    /\b(?:(?:const|let|var)\s+[\w$]+\s*=|(?:function|def)\s+\w+\s*\([^)]*\)\s*[:{]|from\s+[\w.]+\s+import\s)/;
  const statement =
    /^\s*(?:[\w$.]+\([^()\n]*\)\s*;?\s*$|[\w$]+\s*=\s*["'\d[{]|select\s+(?:\*|[\w.]+(?:\s*,\s*[\w.]+)*)\s+from\s+\w)/im;
  const command =
    /(?:^|:\s+)\s*(?:(?:echo|Write-Output|Get-ChildItem)\s+\S|(?:curl|wget)\s+(?:-|https?:)|git\s+(?:diff|status|checkout|commit|push|add)\b|(?:npm|bun|pip)\s+(?:run|install|add)\b|(?:python\d*|node|bash|pwsh|powershell)\s+(?:-|\.?[/\\]|[\w.-]+\.(?:py|js|sh|ps1)\b))/m;
  if (declaration.test(text)) return "code-declaration";
  if (statement.test(text)) return "code-statement";
  if (command.test(text)) return "shell-command";
}

export function isReviewProse(text: string) {
  return reviewProseRule(text) === undefined;
}
