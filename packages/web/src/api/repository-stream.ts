import { readEvents } from "./stream";

export async function readRepositoryStream<T, P>(
  response: Response,
  checkResult: (result: T) => T,
  checkPreview: (preview: P) => P,
  onPreview: (preview: P) => void,
  failure: (status: number, detail: unknown) => Error,
  signal?: AbortSignal,
  updateEvent: "preview" | "progress" = "preview",
): Promise<T> {
  if (
    !response.body ||
    !response.headers.get("Content-Type")?.includes("text/event-stream")
  )
    throw new Error("Repository stream missing.");
  let result!: T;
  await readEvents(
    response.body,
    (event, data) => {
      signal?.throwIfAborted();
      if (!data.length) return "continue";
      const payload = JSON.parse(data.join("\n"));
      if (event === updateEvent) {
        onPreview(checkPreview(payload));
        return "continue";
      }
      if (event === "done") {
        result = checkResult(payload);
        return "done";
      }
      if (
        event === "error" &&
        Number.isInteger(payload?.status) &&
        payload.status >= 400 &&
        payload.status <= 599
      )
        throw failure(payload.status, payload);
      throw new Error("Invalid repository stream event.");
    },
    "Repository",
    true,
  );
  signal?.throwIfAborted();
  return result;
}
