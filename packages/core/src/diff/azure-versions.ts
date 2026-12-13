import type { ProviderFile } from "../pulls/snapshots/patches";
import { RepositoryError } from "../repository/errors";
import {
  azureItemText,
  itemUrl,
  maxCompareBytes,
  sides,
} from "./file-contents";
import type { StreamedText } from "./streamed-patch";

type Version = string | StreamedText;

export async function azureVersions(
  ctx: Parameters<typeof azureItemText>[0],
  { file, row, before, after }: ProviderFile,
): Promise<{ reason: string } | { before: Version; after: Version }> {
  if (row.submodule)
    return { reason: "Submodule change; no text diff is available." };
  const flags = file.status
    .toLowerCase()
    .split(",")
    .map((flag) => flag.trim());
  if (flags.includes("rename") && !file.previousPath)
    return {
      reason: "Azure DevOps did not provide the previous path for this rename.",
    };
  const [original, updated] = await Promise.all(
    sides(file, before, after).map(async (side) => {
      if (!side) return "";
      const item = await azureItemText(
        ctx,
        side.path,
        side.version,
        maxCompareBytes,
      );
      if (typeof item === "string" || !("tooLarge" in item)) return item;
      const url = itemUrl(ctx.root, side.path, side.version, true);
      url.searchParams.set("$format", "octetStream");
      url.searchParams.delete("includeContentMetadata");
      url.searchParams.delete("includeContent");
      return {
        open: async () => {
          const response = await ctx.request(
            url,
            undefined,
            "application/octet-stream",
          );
          if (
            response.headers.get("content-type")?.includes("application/json")
          ) {
            await response.body?.cancel();
            throw new RepositoryError(
              "Azure DevOps did not return the raw file for the streaming comparison.",
            );
          }
          return response;
        },
      };
    }),
  );
  if (typeof original !== "string" && "reason" in original) return original;
  if (typeof updated !== "string" && "reason" in updated) return updated;
  return { before: original, after: updated };
}
