// Match runner conventions, not a list of supported programming languages.
export function isTestPath(path: string) {
  const parts = path.split(/[\\/]/);
  const name = parts.pop() ?? "";
  if (/\.(?:bats|phpt|t)$/i.test(name) || /\.t\.sol$/i.test(name)) return true;
  if (
    /^(?:\.|(?:dockerfile|makefile|cmakelists\.txt)(?:\.|$))/i.test(name) ||
    /(?:\.config\.[^.]+|\.(?:jsonc?|ya?ml|toml|ini|xml|csproj|fsproj|vbproj|sln|lock|snap))$/i.test(
      name,
    )
  )
    return false;
  const stem = name.replace(/\.[^.]+$/, "");
  return (
    parts.some(
      (part) =>
        /^(?:__tests__|__specs__|unit[-_]?tests?|androidTest|commonTest|testthat)$/i.test(
          part,
        ) ||
        /(?:^|[._-])(?:tests?|specs?)$/i.test(part) ||
        /[a-z0-9](?:Tests|Specs)$/.test(part),
    ) ||
    /(?:^|[._-])(?:unit[-_]?tests?|tests?|specs?)(?:\.|$)/i.test(stem) ||
    /^(?:tests?|specs?)[_-]/i.test(stem) ||
    /^(?:Test|Spec)[A-Z0-9]|(?:TestCase|Tests?|Specs?)$/.test(stem)
  );
}
