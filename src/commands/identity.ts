import { getJson, RequestFailed } from "../adapters/http.ts";
import { idTokenClaims } from "../core/publisher.ts";
import { printable } from "../core/text.ts";
import { ExitCode, MergeshipError, remoteFailure } from "./errors.ts";
import type { Platform } from "./platform.ts";
import type { PublishedPackage } from "./published.ts";

export interface Identity {
  /** True for trusted publishing, false for a token. */
  trusted: boolean;
  /** What GitHub says about the workflow. Missing if the job cannot get an ID token. */
  claims: Record<string, unknown> | undefined;
}

/** Makes sure that the registry accepts who is publishing. Changes nothing. */
export async function checkIdentity(
  published: PublishedPackage,
  platform: Platform,
): Promise<Identity> {
  const { registry, idTokens } = platform;
  if (registry.token !== undefined) await published.checkToken();
  else if (!idTokens)
    throw new MergeshipError({
      exitCode: ExitCode.preflight,
      what: "There is nothing to log in to the registry with: no token, and no ID token for trusted publishing.",
      next: "For trusted publishing, give the job `permissions: id-token: write`. Otherwise pass a token as NPM_TOKEN.",
    });
  if (!idTokens) return { trusted: false, claims: undefined };

  const idToken = await requestIdToken(idTokens, registry.url);
  const trusted = registry.token === undefined;
  if (trusted) await published.checkTrust(idToken);
  return { trusted, claims: idTokenClaims(idToken) };
}

async function requestIdToken(
  { url, token }: NonNullable<Platform["idTokens"]>,
  registry: string,
): Promise<string> {
  const address = new URL(url);
  address.searchParams.set("audience", `npm:${new URL(registry).hostname}`);
  let answer: Awaited<ReturnType<typeof getJson>>;
  try {
    answer = await getJson(address.href, { token, accept: "application/json" });
  } catch (error) {
    throw error instanceof RequestFailed ? remoteFailure(error) : error;
  }
  const { value } = Object(answer.json);
  if (answer.status === 200 && typeof value === "string") return value;
  throw new MergeshipError({
    exitCode: ExitCode.preflight,
    what: `GitHub gave no ID token (${answer.status}) at ${printable(address.origin)}.`,
    next: "Check that the job has `permissions: id-token: write`, then run it again.",
  });
}
