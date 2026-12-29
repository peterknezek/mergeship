import { getJson, RequestFailed } from "./http.ts";

export interface GitHubOptions {
  /** Without a slash at the end. */
  url: string;
  token: string | undefined;
  /** Such as `owner/repo`. */
  repository: string;
}

export function openGitHub({ url, token, repository }: GitHubOptions) {
  const base = `${url}/repos/${repository}`;

  return {
    async defaultBranch(): Promise<string> {
      const accept = "application/vnd.github+json";
      const { status, json } = await getJson(base, { token, accept });
      const { default_branch: branch } = Object(json);
      if (status !== 200 || typeof branch !== "string")
        throw new RequestFailed(base, String(status), status);
      return branch;
    },
  };
}
