import { isRepository } from "../core/plan.ts";
import { printable } from "../core/text.ts";
import { ExitCode, MergeshipError } from "./errors.ts";

/** What the environment variables say about GitHub, npm and the CI job. */
export interface Platform {
  /** All of them, for a command that runs on behalf of the user. It holds secrets. */
  environment: Record<string, string | undefined>;
  registry: {
    /** Without a slash at the end, like the other addresses. */
    url: string;
    token: string | undefined;
  };
  /** Where a job in GitHub Actions gets an ID token, if it has the permission `id-token: write`. */
  idTokens: { url: string; token: string } | undefined;
  /** Reads any other variable, for a file that names one. */
  variable(name: string): string | undefined;
  github: {
    apiUrl: string;
    serverUrl: string;
    token: string | undefined;
    /** Such as `owner/repo`. */
    repository: string | undefined;
    /** The ref that started the job, such as `refs/heads/main`. */
    ref: string | undefined;
    /** The commit that started the job. */
    sha: string | undefined;
    /** The branch that a pull request is merged into. Set only in jobs for a pull request. */
    baseRef: string | undefined;
    /** The file that describes the event that started the job. Set only in GitHub Actions. */
    eventFile: string | undefined;
    /** Path of the running workflow file. Set only in GitHub Actions. */
    workflow: string | undefined;
    /** The files that take the outputs and the summary of a step in GitHub Actions. */
    outputFile: string | undefined;
    summaryFile: string | undefined;
  };
}

/**
 * What `actions/setup-node` before version 7 exports as NODE_AUTH_TOKEN if it is given a
 * `registry-url` and no token.
 */
const SETUP_NODE_PLACEHOLDER = "XXXXX-XXXXX-XXXXX-XXXXX";

/** Reads the environment. An empty variable counts as missing, as GitHub Actions passes them. */
export function readPlatform(
  env: Record<string, string | undefined>,
): Platform {
  const read = (name: string) => env[name]?.trim() || undefined;
  const readToken = (name: string) => {
    const token = read(name);
    return token === SETUP_NODE_PLACEHOLDER ? undefined : token;
  };
  const refuse = (name: string, expected: string) =>
    new MergeshipError({
      exitCode: ExitCode.usage,
      what: `${name} must be ${expected}, but is "${printable(read(name) ?? "")}".`,
      next: `Correct or remove ${name}, then run again.`,
    });

  function address(name: string, standard: string): string {
    const value = read(name) ?? standard;
    if (!/^https?:$/.test(URL.parse(value)?.protocol ?? ""))
      throw refuse(name, "a web address, such as https://example.com");
    return value.replace(/\/+$/, "");
  }

  const idTokenUrl = "ACTIONS_ID_TOKEN_REQUEST_URL";
  const idTokenToken = read("ACTIONS_ID_TOKEN_REQUEST_TOKEN");

  const repository = read("GITHUB_REPOSITORY");
  if (repository !== undefined && !isRepository(repository))
    throw refuse("GITHUB_REPOSITORY", "like owner/repo");

  return {
    environment: env,
    registry: {
      url: address("NPM_CONFIG_REGISTRY", "https://registry.npmjs.org"),
      token: readToken("NPM_TOKEN") ?? readToken("NODE_AUTH_TOKEN"),
    },
    idTokens:
      read(idTokenUrl) !== undefined && idTokenToken !== undefined
        ? { url: address(idTokenUrl, ""), token: idTokenToken }
        : undefined,
    variable: (name) => env[name],
    github: {
      apiUrl: address("GITHUB_API_URL", "https://api.github.com"),
      serverUrl: withoutLogin(
        address("GITHUB_SERVER_URL", "https://github.com"),
      ),
      token: read("GITHUB_TOKEN"),
      repository,
      ref: read("GITHUB_REF"),
      sha: read("GITHUB_SHA"),
      baseRef: read("GITHUB_BASE_REF"),
      eventFile: read("GITHUB_EVENT_PATH"),
      // Such as owner/repo/.github/workflows/release.yml@refs/heads/main.
      workflow: /^[^/]+\/[^/]+\/([^@]+)@/.exec(
        read("GITHUB_WORKFLOW_REF") ?? "",
      )?.[1],
      outputFile: read("GITHUB_OUTPUT"),
      summaryFile: read("GITHUB_STEP_SUMMARY"),
    },
  };
}

/** The server address becomes part of links that everyone can read. */
function withoutLogin(address: string): string {
  return address.replace(/^(https?:\/\/)[^/]*@/, "$1");
}
