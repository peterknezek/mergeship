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
  /** For a write: it may have happened. */
  readonly unclear: boolean;

  constructor(
    url: string,
    reason: string,
    status?: number,
    { method = "GET", unclear = false } = {},
  ) {
    super(`${method} ${withoutPassword(url)}: ${reason}`);
    this.status = status;
    this.unclear = unclear;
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
    const attempt = await tryOnce(url, { headers });
    if ("status" in attempt) return attempt;
    const wait = pauseAfter(attempt, tries);
    if (wait === undefined) throw new RequestFailed(url, attempt.reason);
    await Bun.sleep(wait);
  }
}

export interface Write {
  method: "POST" | "PATCH";
  url: string;
  token: string | undefined;
  accept: string;
  body?: object;
}

/**
 * Sends a write. If its answer is lost, it may have happened all the same, so `find` looks for
 * the result before anything is sent again. Any answer but a server error or a rate limit is final.
 */
export async function writeJson<T>(
  { method, url, token, accept, body }: Write,
  find: () => Promise<T | undefined>,
): Promise<Answer | { found: T }> {
  const headers = {
    accept,
    ...(body && { "content-type": "application/json" }),
    ...(token !== undefined && { authorization: `Bearer ${token}` }),
  };
  const init = { method, headers, ...(body && { body: JSON.stringify(body) }) };
  for (let tries = 0; ; tries++) {
    const attempt = await tryOnce(url, init);
    if ("status" in attempt) return attempt;
    const wait = pauseAfter(attempt, tries);
    // Also after the last try, because the caller must say what was left behind.
    await Bun.sleep(wait ?? 0);
    if (!attempt.limited) {
      let found: T | undefined;
      try {
        found = await find();
      } catch (error) {
        if (!(error instanceof RequestFailed)) throw error;
        const details = { method, unclear: true };
        throw new RequestFailed(url, attempt.reason, undefined, details);
      }
      if (found !== undefined) return { found };
    }
    if (wait === undefined)
      throw new RequestFailed(url, attempt.reason, undefined, { method });
  }
}

/** How long to wait before the next try, or undefined if there should be none. */
function pauseAfter({ wait = 0 }: Failure, tries: number): number | undefined {
  const pause = PAUSES[tries];
  if (pause === undefined || wait > LONGEST_PAUSE) return undefined;
  return Math.max(pause, wait);
}

interface Failure {
  reason: string;
  /** The server refused to look at the request, so it did nothing. */
  limited?: boolean;
  /** How long the server asks to wait, in milliseconds. */
  wait?: number | undefined;
}

async function tryOnce(
  url: string,
  init: RequestInit,
): Promise<Answer | Failure> {
  const abort = new AbortController();
  const limit = (time: number) =>
    setTimeout(() => abort.abort(new Error("no answer in time")), time);
  let timer = limit(ANSWER_TIME);
  try {
    const response = await fetch(url, { ...init, signal: abort.signal });
    clearTimeout(timer);
    timer = limit(BODY_TIME);
    const text = await response.text();
    const { status } = response;
    if (isLimited(response))
      return {
        reason: `${status}, because the rate limit is used up`,
        limited: true,
        wait: askedWait(response.headers),
      };
    // 501 means that the server does not know the request, which no other try changes.
    if (status >= 500 && status !== 501)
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
