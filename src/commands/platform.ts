import { printable } from "../core/text.ts";
import { ExitCode, MergeshipError } from "./errors.ts";

/** What the environment variables say about GitHub, npm and the CI job. */
export interface Platform {
  registry: {
    /** Without a slash at the end, like the other addresses. */
    url: string;
    token: string | undefined;
  };
  github: {
    apiUrl: string;
    serverUrl: string;
    token: string | undefined;
    /** Such as `owner/repo`. */
    repository: string | undefined;
    /** The ref that started the job, such as `refs/heads/main`. */
    ref: string | undefined;
    /** Path of the running workflow file. Set only in GitHub Actions. */
    workflow: string | undefined;
  };
}

/** Reads the environment. An empty variable counts as missing, as GitHub Actions passes them. */
export function readPlatform(
  env: Record<string, string | undefined>,
): Platform {
  const read = (name: string) => env[name]?.trim() || undefined;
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

  const repository = read("GITHUB_REPOSITORY");
  if (repository !== undefined && !/^[\w.-]+\/[\w.-]+$/.test(repository))
    throw refuse("GITHUB_REPOSITORY", "like owner/repo");

  return {
    registry: {
      url: address("NPM_CONFIG_REGISTRY", "https://registry.npmjs.org"),
      token: read("NPM_TOKEN") ?? read("NODE_AUTH_TOKEN"),
    },
    github: {
      apiUrl: address("GITHUB_API_URL", "https://api.github.com"),
      serverUrl: address("GITHUB_SERVER_URL", "https://github.com"),
      token: read("GITHUB_TOKEN"),
      repository,
      ref: read("GITHUB_REF"),
      // Such as owner/repo/.github/workflows/release.yml@refs/heads/main.
      workflow: /^[^/]+\/[^/]+\/([^@]+)@/.exec(
        read("GITHUB_WORKFLOW_REF") ?? "",
      )?.[1],
    },
  };
}
