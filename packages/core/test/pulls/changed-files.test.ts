import { expect, it } from "vitest";
import { azureFileEntries } from "../../src/pulls/changed-files";

it.each([null, "", 42, "/private\0path"])(
  "rejects a deletion with a null current path and an unusable original path (%#)",
  (originalPath) => {
    const read = () =>
      azureFileEntries(
        [
          {
            item: { path: null },
            changeType: "delete",
            originalPath,
            sourceServerItem: "/not-a-substitute",
          },
        ],
        undefined,
        undefined,
        "iteration-changes",
      );
    expect(read).toThrowError(
      expect.objectContaining({
        field: "change.path",
        received: "null",
        providerOperation: "iteration-changes",
      }),
    );
  },
);
