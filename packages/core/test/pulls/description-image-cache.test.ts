import { expect, it, onTestFinished, vi } from "vitest";
import {
  DescriptionImageCache,
  readDescriptionImage,
} from "../../src/pulls/description-image";
import {
  descriptionImageKey,
  descriptionImageSources,
} from "../../src/pulls/description-markdown";

const repository = "https://github.com/example/project";
const url = new URL("https://user-images.githubusercontent.com/1/chart.png");
const signal = new AbortController().signal;
const png = Buffer.from("89504e470d0a1a0a", "hex");

it.each(["![Hidden](secret.png)", '<img src="secret.png" alt="Hidden">'])(
  "does not authorise image markup inside hidden comments: %s",
  (image) => {
    const text = `Visible <!-- ${image} --> text.\n\n<!-- hidden\n\n${image}\n\n--> ![Visible](public.png)`;
    expect([...descriptionImageSources(text).values()]).toEqual(["public.png"]);
    expect(descriptionImageSources(`<!-- unfinished\n\n${image}`).size).toBe(0);
  },
);

it("reads a relative Azure file-comment image at the iteration that supplied the comment", async () => {
  const grant = {
    url: "https://dev.azure.com/org/proj/_git/tool",
    auth: "token",
    token: "fixture",
  } as const;
  const id = "11111111-2222-3333-4444-555555555555";
  const head = "b".repeat(40);
  let latestHead = head;
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/repositories/tool"))
        return Response.json({ id });
      if (url.pathname.endsWith("/pullrequests/7"))
        return Response.json({ pullRequestId: 7, repository: { id } });
      if (url.pathname.endsWith("/iterations"))
        return Response.json({
          value: [
            {
              id: 3,
              sourceRefCommit: { commitId: latestHead },
              commonRefCommit: { commitId: "a".repeat(40) },
            },
          ],
        });
      if (url.pathname.endsWith("/threads")) {
        latestHead = "c".repeat(40);
        return Response.json({
          value: [
            {
              id: 8,
              threadContext: { filePath: "/view.ts" },
              pullRequestThreadContext: {
                iterationContext: { secondComparingIteration: 3 },
              },
              comments: [
                {
                  id: 1,
                  commentType: "text",
                  content: "![Diagram](chart.png)",
                  author: { displayName: "Reader" },
                  publishedDate: "2026-03-01T10:00:00Z",
                },
              ],
            },
          ],
        });
      }
      expect(url.pathname).toMatch(/\/items$/);
      expect(url.searchParams.get("versionDescriptor.version")).toBe(head);
      return new Response(png);
    });
  onTestFinished(() => provider.mockRestore());
  const result = await readDescriptionImage(
    grant,
    { mode: "github", token: "fixture" },
    7,
    `file/8:1/${descriptionImageKey("chart.png")}`,
    signal,
    new DescriptionImageCache(),
  );
  expect(result.preview).toMatch(/^data:image\/png/);
});

it("shares only overlapping live description reads and checks each remaining image independently", async () => {
  const cache = new DescriptionImageCache();
  const grant = { url: repository, auth: "token", token: "fixture" } as const;
  const credentials = { mode: "github", token: "fixture" } as const;
  const controller = new AbortController();
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let description = "![A](a.png) ![B](b.png) ![C](c.png)";
  let metadata = 0;
  const images: string[] = [];
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/pulls/7")) {
        metadata++;
        await wait;
        return Response.json({
          number: 7,
          head: { sha: "a".repeat(40) },
          body: description,
        });
      }
      images.push(path.split("/").at(-1) ?? "");
      return new Response(png);
    });
  onTestFinished(() => provider.mockRestore());
  const read = (file: string, lifetime = signal) =>
    readDescriptionImage(
      grant,
      credentials,
      7,
      descriptionImageKey(file),
      lifetime,
      cache,
    );
  const first = read("a.png", controller.signal);
  const others = Promise.all([read("b.png"), read("c.png")]);
  controller.abort();
  await expect(first).rejects.toMatchObject({ name: "AbortError" });
  release();
  expect(await others).toHaveLength(2);
  expect(metadata).toBe(1);
  expect(images.sort()).toEqual(["b.png", "c.png"]);
  description = "Removed";
  await expect(read("b.png")).rejects.toThrow("no longer");
  expect(metadata).toBe(2);
  expect(images).toHaveLength(2);
});

it("discards pending image membership on grant replacement without disturbing the new read", async () => {
  const cache = new DescriptionImageCache();
  const grant = {
    url: repository,
    auth: "token",
    token: "old-fixture",
  } as const;
  const credentials = { mode: "github", token: "fixture" } as const;
  const pending: Array<(response: Response) => void> = [];
  const metadata = vi.fn(
    () => new Promise<Response>((resolve) => pending.push(resolve)),
  );
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      String(input).includes("/pulls/7") ? metadata() : new Response(png),
    );
  onTestFinished(() => provider.mockRestore());
  const read = (token: string, name: string) =>
    readDescriptionImage(
      { ...grant, token },
      credentials,
      7,
      descriptionImageKey(name),
      signal,
      cache,
    );
  const previous = read("old-fixture", "old.png");
  await vi.waitFor(() => expect(metadata).toHaveBeenCalledOnce());
  cache.clear(repository);
  const next = read("new-fixture", "new.png");
  await vi.waitFor(() => expect(metadata).toHaveBeenCalledTimes(2));
  const description = (body: string) =>
    Response.json({ number: 7, head: { sha: "a".repeat(40) }, body });
  pending[0](description("![Old](old.png)"));
  await expect(previous).rejects.toMatchObject({ name: "AbortError" });
  const overlap = read("new-fixture", "extra.png");
  pending[1](description("![New](new.png) ![Extra](extra.png)"));
  expect(await Promise.all([next, overlap])).toHaveLength(2);
  expect(metadata).toHaveBeenCalledTimes(2);
});

it("re-fetches on a contradictory 304 and doesn't retain a replacement marked no-store", async () => {
  const cache = new DescriptionImageCache();
  const request = vi
    .fn<(etag?: string) => Promise<Response>>()
    .mockResolvedValueOnce(new Response(png, { headers: { ETag: '"old"' } }))
    .mockResolvedValueOnce(
      new Response(null, { status: 304, headers: { ETag: '"different"' } }),
    )
    .mockResolvedValueOnce(
      new Response("GIF89a", {
        headers: { ETag: '"new"', "Cache-Control": "private, no-store" },
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  const read = () => cache.read(repository, "one", url, request, signal);
  expect(await read()).toMatchObject({
    preview: expect.stringMatching(/^data:image\/png/),
  });
  expect(await read()).toEqual({
    preview: expect.stringMatching(/^data:image\/gif/),
  });
  expect(await read()).toMatchObject({ status: 403 });
  expect(request.mock.calls.map(([etag]) => etag)).toEqual([
    undefined,
    '"old"',
    undefined,
    undefined,
  ]);
});

it("evicts old previews by encoded size and retains a recently revalidated preview", async () => {
  const cache = new DescriptionImageCache();
  const bytes = Buffer.alloc(4 * 1024 * 1024);
  png.copy(bytes);
  const request = vi.fn(async (etag?: string) =>
    etag
      ? new Response(null, { status: 304 })
      : new Response(bytes, { headers: { ETag: '"large"' } }),
  );
  for (const number of [1, 2, 1, 3, 1, 2]) {
    await cache.read(repository, String(number), url, request, signal);
  }
  expect(request.mock.calls.flat()).toEqual([
    undefined,
    undefined,
    '"large"',
    undefined,
    '"large"',
    undefined,
  ]);
});
