import { ModelRetryDeferredError } from "@workspace/core/pull-report";
import { expect, it, vi } from "vitest";
import { app, engine, login } from "../fixtures/account";

it("discovers review models only for the signed-in session and redacts SDK errors", async () => {
  const api = app();
  expect((await api.request("/api/review-models")).status).toBe(401);
  const response = await api.request("/api/auth", login);
  const headers = {
    Cookie: response.headers.get("Set-Cookie")?.split(";")[0] ?? "",
    "Accept-Encoding": "gzip",
  };
  const models = [{ id: "test-model", name: "Test model" }];
  vi.mocked(engine.listReviewModels)
    .mockResolvedValueOnce(models)
    .mockRejectedValueOnce(new Error("private SDK error"))
    .mockRejectedValueOnce(new ModelRetryDeferredError());
  expect(
    await (await api.request("/api/review-models", { headers })).json(),
  ).toEqual(models);
  expect(engine.listReviewModels).toHaveBeenCalledWith(
    { mode: "github", token: "fake-test-secret" },
    expect.any(AbortSignal),
  );
  const failed = await api.request("/api/review-models", { headers });
  expect(failed.status).toBe(502);
  expect(failed.headers.has("Content-Encoding")).toBe(false);
  expect(await failed.text()).not.toContain("private SDK error");
  const delayed = await api.request("/api/review-models", { headers });
  expect(delayed.status).toBe(502);
  expect(await delayed.json()).toMatchObject({
    error: expect.stringContaining("Try again later"),
  });
});
