import { expect, it, vi } from "vitest";
import { DescriptionImageCache } from "../../src/pulls/description-image";

const repository = "https://github.com/example/project";
const url = new URL("https://user-images.githubusercontent.com/1/chart.png");
const signal = new AbortController().signal;
const png = Buffer.from("89504e470d0a1a0a", "hex");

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
