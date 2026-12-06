import { RepositoryError } from "./errors";

export function isRetryDelay(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    Number.isFinite(new Date(Date.now() + value).getTime())
  );
}

export class RepositoryRateLimitError extends RepositoryError {
  readonly retryAt: number;

  constructor(message: string, retryAfterMs: number) {
    super(message, 429);
    this.retryAt = Date.now() + retryAfterMs;
  }

  get retryAfterMs() {
    return Math.max(0, this.retryAt - Date.now());
  }
}

export function providerRateLimit(response: Response, github: boolean) {
  const { status, headers } = response;
  const retry = headers.get("retry-after");
  const exhausted = github && headers.get("x-ratelimit-remaining") === "0";
  if (
    status !== 429 &&
    !(github && status === 403 && (exhausted || retry !== null))
  )
    return;

  const now = Date.now();
  const reset = exhausted && headers.get("x-ratelimit-reset");
  const delays = [
    retry &&
      (/^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - now),
    reset && /^\d+$/.test(reset) && Number(reset) * 1000 - now,
  ].filter(isRetryDelay);
  return new RepositoryRateLimitError(
    `${github ? "GitHub" : "The repository provider"} is rate-limiting requests (HTTP ${status}). Wait before retrying.`,
    delays.length ? Math.max(...delays) : 60_000,
  );
}
