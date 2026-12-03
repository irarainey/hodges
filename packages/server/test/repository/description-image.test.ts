import { descriptionImageKey } from "@workspace/core/description-markdown";
import { afterEach, expect, it, vi } from "vitest";
import { app, azure, connect, github, login } from "../fixtures/repository";

afterEach(() => vi.restoreAllMocks());
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jLKsAAAAASUVORK5CYII=";
const image = () => new Response(Buffer.from(png, "base64"));
function preview(
  api: ReturnType<typeof app>,
  cookie: string,
  url: string,
  src: string,
) {
  return api.request(
    `/api/repositories?${new URLSearchParams({ url, pull: "7", image: descriptionImageKey(src) })}`,
    { headers: { Cookie: cookie } },
  );
}

it("resolves only the selected grant's current description and reads repository images at its PR head", async () => {
  const api = app(),
    cookie = await login(api);
  const head = "b".repeat(40);
  const src = "screens/flow%20chart.png";
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address, init) => {
      const url = new URL(String(address));
      expect(url.origin).toBe("https://api.github.com");
      if (url.pathname.endsWith("/pulls")) return Response.json([]);
      if (url.pathname.endsWith("/pulls/7"))
        return Response.json({
          number: 7,
          head: { sha: head },
          body: `![Chart](${src})`,
        });
      expect(url.pathname).toBe(
        "/repos/acme/reviews/contents/screens/flow%20chart.png",
      );
      expect(url.searchParams.get("ref")).toBe(head);
      expect(init).toMatchObject({
        redirect: "error",
        headers: { Accept: "application/vnd.github.raw+json" },
      });
      return image();
    });
  expect((await preview(api, cookie, github, src)).status).toBe(403);
  expect(provider).not.toHaveBeenCalled();
  expect((await connect(api, cookie, { url: github, auth: "github" })).ok).toBe(
    true,
  );
  provider.mockClear();
  expect(
    await (await preview(api, cookie, github, "stale.png")).json(),
  ).toMatchObject({ error: expect.stringMatching(/no longer/) });
  expect(provider).toHaveBeenCalledTimes(1);
  const response = await preview(api, cookie, github, src);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toBe(`data:image/png;base64,${png}`);
});

it("checks each GitHub upload redirect without credentials and rejects disallowed destinations or oversized/non-image bodies", async () => {
  const api = app(),
    cookie = await login(api);
  const src =
    "https://github.com/user-attachments/assets/00000000-0000-4000-8000-000000000001";
  const media = "https://private-user-images.githubusercontent.com/1/chart.png";
  let destination = media;
  let body = image;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    const url = new URL(String(address));
    if (url.origin === "https://api.github.com") {
      if (url.pathname.endsWith("/pulls")) return Response.json([]);
      return Response.json({
        number: 7,
        body: `<img src="${src}" alt="Chart">`,
      });
    }
    expect(init).toMatchObject({ redirect: "manual", credentials: "omit" });
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    if (url.href === src) return Response.redirect(destination);
    expect(url.href).toBe(media);
    return body();
  });
  await connect(api, cookie, { url: github, auth: "github" });
  const read = async () => (await preview(api, cookie, github, src)).json();
  expect(await read()).toBe(`data:image/png;base64,${png}`);
  destination = "https://unrelated.example/image.png";
  expect(await read()).toMatchObject({
    error: expect.stringContaining("cannot be previewed"),
  });
  destination = media;
  body = () =>
    new Response("<svg/>", { headers: { "Content-Type": "image/png" } });
  expect(await read()).toMatchObject({
    error: expect.stringContaining("Only PNG"),
  });
  body = () => new Response(new Uint8Array(5 * 1024 * 1024 + 1));
  expect(await read()).toMatchObject({
    error: expect.stringContaining("5 MiB"),
  });
});

it("reads an Azure PR attachment through the saved repository, including project-ID links", async () => {
  const api = app(),
    cookie = await login(api);
  const id = "00000000-0000-4000-8000-000000000001";
  const project = "00000000-0000-4000-8000-000000000002";
  const path = `/_apis/git/repositories/${id}/pullRequests/7/attachments/flow%20chart.png`;
  const src = `https://dev.azure.com/acme/${project}${path}`;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    const url = new URL(String(address));
    expect(url.origin).toBe("https://dev.azure.com");
    expect(url.pathname).toMatch(/^\/acme\/Project%20One\//);
    if (url.pathname.endsWith("/Changes")) return Response.json({ id });
    if (url.pathname.endsWith("/pullrequests"))
      return Response.json({ value: [] });
    if (url.pathname.endsWith("/pullrequests/7"))
      return Response.json({
        pullRequestId: 7,
        repository: { id, project: { id: project } },
        description: `![Screenshot](${src})`,
      });
    expect(url.pathname.toLowerCase()).toBe(
      `/acme/Project%20One${path}`.toLowerCase(),
    );
    expect(init).toMatchObject({
      redirect: "error",
      headers: { Accept: "application/octet-stream" },
    });
    return image();
  });
  await connect(api, cookie, { url: azure, auth: "token", token: "fixture" });
  expect(await (await preview(api, cookie, azure, src)).json()).toBe(
    `data:image/png;base64,${png}`,
  );
});
