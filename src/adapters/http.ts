/** Waits before the second and the third try, in milliseconds. */
const PAUSES = [250, 1000];
/** The longest wait a server can ask for. Beyond it, failing is more useful than waiting. */
const LONGEST_PAUSE = 10_000;
/** Time for the answer to start, and then for its body, which can be many megabytes. */
const ANSWER_TIME = 10_000;
const BODY_TIME = 60_000;

export interface Answer {
  status: number;
  /** The parsed body, or undefined if it is not JSON. */
  json: unknown;
}

/** A request without a usable answer. It never says that something does not exist. */
export class RequestFailed extends Error {
  /** The status of a final answer. Missing after an outage or a rate limit. */
  readonly status: number | undefined;

  constructor(url: string, reason: string, status?: number) {
    super(`GET ${withoutPassword(url)}: ${reason}`);
    this.status = status;
  }
}

/**
 * Reads JSON. Tries again after a network error, a server error and a rate limit, and throws
 * RequestFailed if that does not help. Any other status is an answer.
 */
export async function getJson(
  url: string,
  { token, accept }: { token: string | undefined; accept: string },
): Promise<Answer> {
  const headers = {
    accept,
    ...(token !== undefined && { authorization: `Bearer ${token}` }),
  };
  for (let tries = 0; ; tries++) {
    const attempt = await tryOnce(url, headers);
    if ("status" in attempt) return attempt;
    const pause = PAUSES[tries];
    const wait = Math.max(pause ?? 0, attempt.wait ?? 0);
    if (pause === undefined || wait > LONGEST_PAUSE)
      throw new RequestFailed(url, attempt.reason);
    await Bun.sleep(wait);
  }
}

interface Failure {
  reason: string;
  /** How long the server asks to wait, in milliseconds. */
  wait?: number | undefined;
}

async function tryOnce(
  url: string,
  headers: Record<string, string>,
): Promise<Answer | Failure> {
  const abort = new AbortController();
  const limit = (time: number) =>
    setTimeout(() => abort.abort(new Error("no answer in time")), time);
  let timer = limit(ANSWER_TIME);
  try {
    const response = await fetch(url, { headers, signal: abort.signal });
    clearTimeout(timer);
    timer = limit(BODY_TIME);
    const text = await response.text();
    const { status } = response;
    if (isLimited(response))
      return {
        reason: `${status}, because the rate limit is used up`,
        wait: askedWait(response.headers),
      };
    if (status >= 500)
      return { reason: String(status), wait: askedWait(response.headers) };
    return { status, json: parse(text) };
  } catch (error) {
    return { reason: (error as Error).message };
  } finally {
    clearTimeout(timer);
  }
}

/** GitHub also answers 403 when the limit is used up. */
function isLimited({ status, headers }: Response): boolean {
  return (
    status === 429 ||
    (status === 403 &&
      (headers.has("retry-after") ||
        headers.get("x-ratelimit-remaining") === "0"))
  );
}

function askedWait(headers: Headers): number | undefined {
  const seconds = Number(headers.get("retry-after") ?? Number.NaN);
  if (!Number.isNaN(seconds)) return seconds * 1000;
  const reset = headers.get("x-ratelimit-reset");
  return headers.get("x-ratelimit-remaining") === "0" && reset !== null
    ? Number(reset) * 1000 - Date.now()
    : undefined;
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function withoutPassword(address: string): string {
  const { origin, pathname } = new URL(address);
  return origin + pathname;
}
