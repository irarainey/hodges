import { expect, it, vi } from "vitest";
import { HttpApiClient } from "../../src/api/http";

const repo = "https://github.com/example/project";
const preview = "data:image/gif;base64,R0lGODdh";
const tag = 'W/"ea443026-3db7-42e5-bb88-6c8ef5ef6b02"';
const full = () => Response.json(preview, { headers: { ETag: tag } });
const notModified = (etag = tag) =>
  new Response(null, { status: 304, headers: { ETag: etag } });

it("never displays a copy on an unsolicited or mismatched confirmation", async () => {
  const transport = vi
    .fn()
    .mockResolvedValueOnce(notModified())
    .mockResolvedValueOnce(full())
    .mockResolvedValueOnce(notModified('W/"other"'))
    .mockResolvedValueOnce(notModified());
  const client = new HttpApiClient(transport);
  const read = () =>
    client.getDescriptionImage(repo, 7, "key", new AbortController().signal);
  await expect(read()).rejects.toThrow("confirmation");
  expect(await read()).toBe(preview);
  await expect(read()).rejects.toThrow("confirmation");
  await expect(read()).rejects.toThrow("confirmation");
  expect(
    transport.mock.calls.map(([, init]) =>
      new Headers(init.headers).get("If-None-Match"),
    ),
  ).toEqual([null, null, tag, null]);
});

it.each(["remove repository", "sign out"])(
  "discards copies and ignores late replies on %s",
  async (action) => {
    let release!: () => void;
    const transport = vi
      .fn()
      .mockResolvedValueOnce(full())
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            release = () => resolve(full());
          }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(notModified());
    const client = new HttpApiClient(transport);
    const read = () =>
      client.getDescriptionImage(repo, 7, "key", new AbortController().signal);
    expect(await read()).toBe(preview);
    const pending = read();
    await (action === "sign out"
      ? client.signOut()
      : client.removeRepository(repo));
    release();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(read()).rejects.toThrow("confirmation");
    expect(
      new Headers(transport.mock.lastCall?.[1].headers).has("If-None-Match"),
    ).toBe(false);
  },
);
