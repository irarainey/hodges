import { RepositoryAccessError } from "@workspace/core/repositories";
import { expect, it, onTestFinished, vi } from "vitest";
import { channels } from "../../src/ipc/channels";
import type {
  DesktopRequests,
  RegisterRepositoryHandler,
} from "../../src/ipc/requests";
import { registerRepositoryHandlers } from "../../src/repository/handlers";

it("checks the saved grant before showing rows and honours cancellation before enrichment starts", async () => {
  const credentials = { mode: "github", token: "private-token" } as const;
  const grant = {
    url: "https://github.com/acme/project",
    auth: "github",
  } as const;
  const requests: DesktopRequests = { activeReviews: new Map() };
  let list!: Parameters<RegisterRepositoryHandler>[2];
  const reset = registerRepositoryHandlers(
    (channel, _, handler) => {
      if (channel === channels.listPullRequests) list = handler;
    },
    {
      profile: async () => ({ credentials, repositories: [grant] }),
      read: async () => credentials,
      removeRepository: vi.fn(),
      saveRepository: vi.fn(),
    },
    {
      listReviewModels: vi.fn(),
      summariseFile: vi.fn(),
      summarisePull: vi.fn(),
    },
    requests,
  );
  const provider = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json([
      {
        number: 7,
        title: "Work",
        head: { ref: "topic" },
        base: { ref: "main" },
        body: "private-body",
      },
    ]),
  );
  onTestFinished(() => {
    provider.mockRestore();
    reset();
  });
  const input = {
    id: crypto.randomUUID(),
    page: 1,
    url: grant.url,
    stream: true,
  };
  const shown = vi.fn((id: string) => requests.displayReads?.get(id)?.abort());
  await expect(
    list({ ...input, url: `${grant.url}-other` }, shown),
  ).rejects.toBeInstanceOf(RepositoryAccessError);
  expect(shown).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
  await expect(list(input, shown)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(shown).toHaveBeenCalledWith(input.id, {
    items: [
      {
        number: 7,
        title: "Work",
        source: "topic",
        target: "main",
        author: "Unknown author",
      },
    ],
    more: false,
  });
  expect(provider).toHaveBeenCalledOnce();
  expect(requests.displayReads?.size).toBe(0);
});
