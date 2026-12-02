import { isRecord } from "./context";

// Azure can combine VersionControlChangeType flags, for example "rename, edit".
const changeTypes = [
  "none",
  "add",
  "edit",
  "encoding",
  "rename",
  "delete",
  "undelete",
  "branch",
  "merge",
  "lock",
  "rollback",
  "sourceRename",
  "targetRename",
  "property",
  "all",
] as const;

function changeType(value: unknown) {
  if (value === undefined) return "missing";
  if (value === null) return "null";
  if (typeof value !== "string" || value.length > 256) return "unrecognized";
  const flags = new Set(
    value
      .toLowerCase()
      .split(",")
      .map((flag) => flag.trim()),
  );
  const known = changeTypes.filter((type) => flags.has(type.toLowerCase()));
  return known.length === flags.size ? known.join(",") : "unrecognized";
}

function pathState(value: unknown) {
  if (value === undefined) return "missing";
  if (value === null) return "null";
  if (typeof value !== "string") return "non-string";
  return value.length ? "present" : "empty";
}

function objectType(value: unknown) {
  if (value === undefined) return "missing";
  if (value === null) return "null";
  return (
    (["blob", "tree", "commit", "tag"] as const).find(
      (type) => type === value,
    ) ?? "unrecognized"
  );
}

export function azureChangeDetails(page: unknown[], changeInPage: number) {
  const row: unknown = page[changeInPage - 1];
  const change = isRecord(row) ? row : undefined;
  const item = isRecord(change?.item) ? change.item : undefined;
  return {
    changeInPage,
    changesInPage: page.length,
    changeType: changeType(change?.changeType),
    itemType: objectType(item?.gitObjectType),
    originalPath: pathState(change?.originalPath),
    sourceServerItem: pathState(change?.sourceServerItem),
  };
}
