import { getJson, RequestFailed } from "./http.ts";

export interface GitHubOptions {
  /** Without a slash at the end. */
  url: string;
  token: string | undefined;
  /** Such as `owner/repo`. */
  repository: string;
}

export const COMMITS_PER_PAGE = 100;

const accept = "application/vnd.github+json";

export function openGitHub({ url, token, repository }: GitHubOptions) {
  const base = `${url}/repos/${repository}`;

  async function list(path: string, field?: string): Promise<unknown[]> {
    const address = `${base}/${path}`;
    const { status, json } = await getJson(address, { token, accept });
    if (status !== 200)
      throw new RequestFailed(address, String(status), status);
    const found = field === undefined ? json : Object(json)[field];
    if (!Array.isArray(found))
      throw new RequestFailed(address, "the answer has no list");
    return found;
  }

  return {
    /**
     * One page of the commits reachable from `to` but not from `from`, as GitHub describes them.
     * It has fewer than COMMITS_PER_PAGE entries only if it is the last one.
     */
    commits(
      { from, to }: { from: string | undefined; to: string },
      page: number,
    ): Promise<unknown[]> {
      const paging = `per_page=${COMMITS_PER_PAGE}&page=${page}`;
      return from === undefined
        ? list(`commits?sha=${to}&${paging}`)
        : list(`compare/${from}...${to}?${paging}`, "commits");
    },

    /** The pull requests that contain a commit, also open ones. */
    pullRequests(sha: string): Promise<unknown[]> {
      return list(`commits/${sha}/pulls`);
    },

    async defaultBranch(): Promise<string> {
      const { status, json } = await getJson(base, { token, accept });
      const { default_branch: branch } = Object(json);
      if (status !== 200 || typeof branch !== "string")
        throw new RequestFailed(base, String(status), status);
      return branch;
    },
  };
}
