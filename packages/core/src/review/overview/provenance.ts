// Group notes live in the session cache by reference. Keep their full file
// membership on the host without spending the model's bounded evidence budget.
const paths = new WeakMap<object, readonly string[]>();

export function sourcePaths(input: { path: string }): readonly string[] {
  return paths.get(input) ?? [input.path];
}

export function withSourcePaths<T extends object>(
  input: T,
  sources: Iterable<string>,
): T {
  paths.set(input, [...new Set(sources)]);
  return input;
}
