import type { Attestation } from "../core/registry.ts";
import { type Answer, getJson, RequestFailed, writeJson } from "./http.ts";

export interface RegistryOptions {
  /** Without a slash at the end. */
  url: string;
  token: string | undefined;
}

export type Registry = ReturnType<typeof openRegistry>;

export function openRegistry({ url: base, token }: RegistryOptions) {
  // Not the abbreviated document, which has no gitHead.
  const get = (path: string) =>
    getJson(`${base}/${path}`, { token, accept: "application/json" });
  const escaped = (name: string) => name.replace("/", "%2f");

  function found(path: string, { status, json }: Answer): object {
    if (status !== 200)
      throw new RequestFailed(`${base}/${path}`, String(status), status);
    if (typeof json !== "object" || json === null || Array.isArray(json))
      throw new RequestFailed(`${base}/${path}`, "the answer is not an object");
    return json;
  }

  return {
    /** The full document of a package, or undefined if it was never published. */
    async document(name: string): Promise<object | undefined> {
      const path = escaped(name);
      const answer = await get(path);
      return answer.status === 404 ? undefined : found(path, answer);
    },

    /**
     * The entry of one version, or undefined if there is none. Unlike the full document, it is
     * not cached for minutes.
     */
    async version(name: string, version: string): Promise<object | undefined> {
      const path = `${escaped(name)}/${version}`;
      const answer = await get(path);
      return answer.status === 404 ? undefined : found(path, answer);
    },

    /** Call it only for a version whose entry announces an attestation. */
    async attestations(name: string, version: string): Promise<Attestation[]> {
      const path = `-/npm/v1/attestations/${escaped(name)}@${version}`;
      const { attestations } = found(path, await get(path)) as {
        attestations?: unknown;
      };
      return Array.isArray(attestations) ? attestations.map(decode) : [];
    },

    /**
     * Trusted publishing: asks for a token for one package in return for an ID token, only to
     * see whether the registry trusts the workflow. The package manager asks for its own.
     */
    async trusts(name: string, idToken: string): Promise<{ refused?: string }> {
      const path = `-/npm/v1/oidc/token/exchange/package/${escaped(name)}`;
      const url = `${base}/${path}`;
      const accept = "application/json";
      // Sending it twice only makes a second token, and nobody uses either.
      const answer = await writeJson(
        { method: "POST", url, token: idToken, accept },
        async () => undefined,
      );
      const { status, json } = answer as Answer;
      const { token, message } = Object(json);
      if (status < 300 && typeof token === "string") return {};
      const reason = typeof message === "string" ? `, ${message}` : "";
      return { refused: `${status}${reason.slice(0, 300)}` };
    },

    /** Whether the registry accepts the token. */
    async acceptsToken(): Promise<boolean> {
      const path = "-/whoami";
      const answer = await get(path);
      if (answer.status === 401 || answer.status === 403) return false;
      found(path, answer);
      return true;
    },
  };
}

function decode(attestation: unknown): Attestation {
  const { predicateType, bundle } = Object(attestation);
  let statement: unknown;
  try {
    const { payload } = bundle.dsseEnvelope;
    statement = JSON.parse(Buffer.from(payload, "base64").toString());
  } catch {
    // The rule in core treats an unreadable statement like a missing one.
  }
  return { predicateType, statement };
}
