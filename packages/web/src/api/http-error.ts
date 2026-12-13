import {
  PullDetailError,
  StaleFileDiffError,
} from "@workspace/core/repositories";
import { providerFailure } from "./provider-failure";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export function httpFailure(status: number, detail: unknown) {
  if (
    detail &&
    typeof detail === "object" &&
    "error" in detail &&
    typeof detail.error === "string"
  ) {
    if (status === 412) return new StaleFileDiffError(detail.error);
    const provider = providerFailure(detail, status);
    if (provider) return Object.assign(provider, { httpStatus: status });
    if ("code" in detail && detail.code === PullDetailError.code) {
      const cause = new PullDetailError();
      return new HttpError(status, cause.message, { cause });
    }

    return new HttpError(status, detail.error);
  }
  return new HttpError(status, `Request failed (HTTP ${status}).`);
}

export function streamHttpFailure(
  payload: unknown,
  failure: (status: number, detail: unknown) => Error,
) {
  if (
    payload &&
    typeof payload === "object" &&
    "status" in payload &&
    typeof payload.status === "number" &&
    Number.isInteger(payload.status) &&
    payload.status >= 400 &&
    payload.status <= 599
  )
    return failure(payload.status, payload);
}
