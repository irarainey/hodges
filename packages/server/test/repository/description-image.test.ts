import { gunzipSync } from "node:zlib";
import { descriptionImageKey } from "@workspace/core/description-markdown";
import { afterEach, expect, it, vi } from "vitest";
import { HttpApiClient } from "../../../web/src/api/http";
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
  headers?: Record<string, string>,
  cachedFirst = false,
) {
  return api.request(
    `/api/repositories?${new URLSearchParams({ url, pull: "7", image: descriptionImageKey(src), ...(cachedFirst && { preview: "cached-first" }) })}`,
    { headers: { Cookie: cookie, ...headers } },
  );
}

it("reads GitLab uploads and pinned project images without following Markdown to another project", async () => {
  const api = app(),
    cookie = await login(api);
  const project = "https://gitlab.com/team/sub/project";
  const apiPath = "/api/v4/projects/team%2Fsub%2Fproject";
  const head = "b".repeat(40),
    base = "a".repeat(40),
    secret = "1".repeat(32);
  let src = `/uploads/${secret}/screen.png`;
  let imageReads = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://gitlab.com");
    expect(new Headers(init?.headers).get("PRIVATE-TOKEN")).toBe("fixture");
    if (url.pathname === `${apiPath}/merge_requests`) return Response.json([]);
    if (url.pathname === `${apiPath}/merge_requests/7`)
      return Response.json({
        iid: 7,
        project_id: 5,
        sha: head,
        diff_refs: { head_sha: head, start_sha: base, base_sha: base },
        description: `![Changed screen](${src})`,
      });
    if (url.pathname === `${apiPath}/repository/files/docs%2Fscreen.png/raw`)
      expect(url.searchParams.get("ref")).toBe(head);
    else expect(url.pathname).toBe(`${apiPath}/uploads/${secret}/screen.png`);
    imageReads++;
    return image();
  });
  expect(
    (
      await connect(api, cookie, {
        url: project,
        auth: "token",
        token: "fixture",
      })
    ).ok,
  ).toBe(true);
  for (const path of [
    src,
    `https://gitlab.com/-/project/5${src}`,
    `${project}${src}`,
    `${project}/-${src}`,
    "docs/screen.png",
  ]) {
    src = path;
    expect(await (await preview(api, cookie, project, src)).json()).toBe(
      `data:image/png;base64,${png}`,
    );
  }
  for (const path of [
    `https://gitlab.com/-/project/6/uploads/${secret}/screen.png`,
    `https://gitlab.com/team/other/uploads/${secret}/screen.png`,
    "https://outside.invalid/screen.png",
  ]) {
    src = path;
    expect((await preview(api, cookie, project, src)).ok).toBe(false);
  }
  expect(imageReads).toBe(5);
});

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

it("reuses image bytes only after a live description and conditional Contents read for the same head and grant", async () => {
  const api = app();
  const cookie = await login(api);
  const src = "chart.png";
  let head = "b".repeat(40);
  let description = `![Chart](${src})`;
  let denied = false;
  const body = Buffer.concat([Buffer.from(png, "base64"), Buffer.alloc(2048)]);
  const expected = `data:image/png;base64,${body.toString("base64")}`;
  const conditions: (string | null)[] = [];
  let downloads = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    const url = new URL(String(address));
    if (url.pathname.endsWith("/pulls")) return Response.json([]);
    if (url.pathname.endsWith("/pulls/7"))
      return Response.json({
        number: 7,
        head: { sha: head },
        body: description,
      });
    expect(url.pathname).toBe("/repos/acme/reviews/contents/chart.png");
    expect(url.searchParams.get("ref")).toBe(head);
    const condition = new Headers(init?.headers).get("If-None-Match");
    conditions.push(condition);
    if (denied) return new Response(null, { status: 403 });
    if (condition === '"chart"') return new Response(null, { status: 304 });
    downloads++;
    return new Response(body, { headers: { ETag: '"chart"' } });
  });
  const grant = { url: github, auth: "github" };
  await connect(api, cookie, grant);
  const first = await preview(api, cookie, github, src, {
    "Accept-Encoding": "gzip",
  });
  expect(first.headers.get("cache-control")).toContain("no-store");
  expect(first.headers.get("content-encoding")).toBe("gzip");
  const tag = first.headers.get("ETag");
  expect.assert(tag);
  expect(tag).not.toContain("chart");
  expect(JSON.parse(gunzipSync(await first.arrayBuffer()).toString())).toBe(
    expected,
  );
  const confirm = () =>
    preview(api, cookie, github, src, { "If-None-Match": tag });
  const unchanged = await confirm();
  expect(unchanged.status).toBe(304);
  expect(unchanged.headers.get("ETag")).toBe(tag);
  expect(unchanged.headers.get("cache-control")).toContain("no-store");
  expect(await unchanged.text()).toBe("");
  expect(downloads).toBe(1);
  denied = true;
  expect((await confirm()).status).toBe(400);
  denied = false;
  description = "Screenshot removed.";
  expect(await (await confirm()).json()).toMatchObject({
    error: expect.stringContaining("no longer"),
  });
  expect(conditions).toEqual([null, '"chart"', '"chart"']);
  description = `![Chart](${src})`;
  head = "c".repeat(40);
  const next = await confirm();
  const nextTag = next.headers.get("etag");
  expect.assert(nextTag);
  expect(await next.json()).toBe(expected);
  const other = await login(api);
  const prefer = (cookie: string) =>
    preview(api, cookie, github, src, { "If-None-Match": nextTag }, true);
  expect((await prefer(cookie)).status).toBe(204);
  expect((await prefer(other)).status).toBe(403);
  await connect(api, other, grant);
  expect(await (await prefer(other)).json()).toBe(expected);
  await connect(api, cookie, grant);
  expect(await (await prefer(cookie)).json()).toBe(expected);
  expect(conditions.slice(3)).toEqual([null, null, null]);
});

it("repairs an unreadable browser preview with an unconditional read, then reopens it without transferring bytes", async () => {
  const api = app(),
    cookie = await login(api);
  const src = "chart.png";
  const bytes = Buffer.from(png, "base64");
  const providerTags: (string | null)[] = [];
  let version = '"unchanged"';
  let denied = false;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    const url = new URL(String(address));
    if (url.pathname.endsWith("/pulls")) return Response.json([]);
    if (url.pathname.endsWith("/pulls/7"))
      return Response.json({
        number: 7,
        head: { sha: "b".repeat(40) },
        body: `![Chart](${src})`,
      });
    const tag = new Headers(init?.headers).get("If-None-Match");
    providerTags.push(tag);
    if (denied) return new Response(null, { status: 403 });
    if (tag === version) return new Response(null, { status: 304 });
    if (version === '"updated"')
      return new Response("GIF89a", { headers: { ETag: version } });
    return new Response(
      providerTags.length === 1 ? bytes.subarray(0, 8) : bytes,
      {
        headers: { ETag: version },
      },
    );
  });
  await connect(api, cookie, { url: github, auth: "github" });
  const statuses: number[] = [];
  const browser = new HttpApiClient(async (path, init) => {
    const headers = new Headers(init?.headers);
    headers.set("Cookie", cookie);
    const response = await api.request(String(path), { ...init, headers });
    statuses.push(response.status);
    if (response.status === 304) expect(response.body).toBeNull();
    return response;
  });
  const read = (fresh?: boolean, onCached?: (preview: string) => void) =>
    browser.getDescriptionImage(
      github,
      7,
      descriptionImageKey(src),
      new AbortController().signal,
      fresh,
      onCached,
    );
  expect(await read()).toBe(
    `data:image/png;base64,${bytes.subarray(0, 8).toString("base64")}`,
  );
  expect(await read(true)).toBe(`data:image/png;base64,${png}`);
  const shown = vi.fn((preview: string) => ({
    preview,
    reads: providerTags.length,
  }));
  expect(await read(false, shown)).toBe(`data:image/png;base64,${png}`);
  expect(shown.mock.results[0].value).toEqual({
    preview: `data:image/png;base64,${png}`,
    reads: 2,
  });
  expect(statuses).toEqual([200, 200, 204, 304]);
  expect(providerTags).toEqual([null, null, '"unchanged"']);
  version = '"updated"';
  const updated = await read(false, shown);
  expect(updated).toBe(
    `data:image/gif;base64,${Buffer.from("GIF89a").toString("base64")}`,
  );
  expect(shown.mock.lastCall).toEqual([`data:image/png;base64,${png}`]);
  expect(statuses.slice(-2)).toEqual([204, 200]);
  denied = true;
  await expect(read(false, shown)).rejects.toThrow();
  expect(shown.mock.lastCall).toEqual([updated]);
  shown.mockClear();
  await expect(read(false, shown)).rejects.toThrow();
  expect(shown).not.toHaveBeenCalled();
});

it("checks each GitHub upload redirect without credentials and rejects disallowed destinations or oversized/non-image bodies", async () => {
  const api = app(),
    cookie = await login(api);
  const src =
    "https://github.com/user-attachments/assets/00000000-0000-4000-8000-000000000001";
  const media = "https://private-user-images.githubusercontent.com/1/chart.png";
  let destination = media;
  let body = (etag: string | null) =>
    etag === '"chart"'
      ? new Response(null, { status: 304 })
      : new Response(Buffer.from(png, "base64"), {
          headers: { ETag: '"chart"' },
        });
  const mediaConditions: (string | null)[] = [];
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
    const headers = new Headers(init?.headers);
    expect(headers.has("authorization")).toBe(false);
    const condition = headers.get("If-None-Match");
    if (url.href === src) {
      expect(condition).toBeNull();
      return Response.redirect(destination);
    }
    expect(url.origin + url.pathname).toBe(media);
    mediaConditions.push(condition);
    return body(condition);
  });
  await connect(api, cookie, { url: github, auth: "github" });
  const read = async () => (await preview(api, cookie, github, src)).json();
  expect(await read()).toBe(`data:image/png;base64,${png}`);
  expect(await read()).toBe(`data:image/png;base64,${png}`);
  destination = `${media}?new-signature`;
  expect(await read()).toBe(`data:image/png;base64,${png}`);
  expect(mediaConditions).toEqual([null, '"chart"', null]);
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
