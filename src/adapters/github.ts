import {
  type Answer,
  getJson,
  RequestFailed,
  type Write,
  writeJson,
} from "./http.ts";

export interface GitHubOptions {
  /** Without a slash at the end. */
  url: string;
  token: string | undefined;
  /** Such as `owner/repo`. */
  repository: string;
}

export type GitHub = ReturnType<typeof openGitHub>;

export interface GitHubRelease {
  id: number;
  /** The page for people. */
  url: string;
  /** Empty without notes. */
  body: string;
}

/** What is written to a GitHub release. */
export interface GitHubReleaseContent {
  tag: string;
  notes: string;
  make_latest: string;
}

export const COMMITS_PER_PAGE = 100;

export const COMMENTS_PER_PAGE = 100;

const accept = "application/vnd.github+json";

export function openGitHub({ url, token, repository }: GitHubOptions) {
  const base = `${url}/repos/${repository}`;

  /** The object at this path, or undefined if there is none. */
  async function find(path: string): Promise<object | undefined> {
    const address = `${base}/${path}`;
    const { status, json } = await getJson(address, { token, accept });
    if (status === 404) return undefined;
    if (status !== 200)
      throw new RequestFailed(address, String(status), status);
    return Object(json);
  }

  const send = <T>(
    method: Write["method"],
    path: string,
    body: object,
    look: () => Promise<T | undefined>,
  ) => writeJson({ method, url: `${base}/${path}`, token, accept, body }, look);

  /** The commit behind a tag, also if the tag is annotated. */
  async function tagCommit(tag: string): Promise<string | undefined> {
    const path = `git/ref/tags/${encodeURIComponent(tag)}`;
    let { object } = Object(await find(path));
    if (object === undefined) return undefined;
    while (object?.type === "tag")
      ({ object } = Object(await find(`git/tags/${object.sha}`)));
    if (typeof object?.sha !== "string")
      throw new RequestFailed(`${base}/${path}`, "the answer has no commit");
    return object.sha;
  }

  /** The GitHub release of a tag. A draft does not count. */
  async function gitHubReleaseOf(
    tag: string,
  ): Promise<GitHubRelease | undefined> {
    const path = `releases/tags/${encodeURIComponent(tag)}`;
    const found = await find(path);
    return found && asGitHubRelease(`${base}/${path}`, found);
  }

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

    tagCommit,
    gitHubReleaseOf,

    /** Whether a commit is the head of a branch or one of its ancestors. */
    async isOnBranch(sha: string, branch: string): Promise<boolean> {
      // A commit that shares no history with the branch, or is not there, is a 404.
      const found = await find(
        `compare/${sha}...${encodeURIComponent(branch)}?per_page=1`,
      );
      return ["ahead", "identical"].includes(Object(found).status);
    },

    /** Whether there is any GitHub release. Counts drafts, but only if the token may see them. */
    async hasGitHubReleases(): Promise<boolean> {
      return (await list("releases?per_page=1")).length > 0;
    },

    /** The tag of the GitHub release that is marked as the latest one. */
    async latestTag(): Promise<string | undefined> {
      const { tag_name: tag } = Object(await find("releases/latest"));
      return typeof tag === "string" ? tag : undefined;
    },

    /** Creates a lightweight tag. Gives the commit that the tag is on now, which can be another. */
    async createTag(tag: string, sha: string): Promise<string> {
      const body = { ref: `refs/tags/${tag}`, sha };
      const look = () => tagCommit(tag);
      const answer = await send("POST", "git/refs", body, look);
      if ("found" in answer) return answer.found;
      if (answer.status === 201) return sha;
      // Somebody else may have been faster.
      const there = answer.status === 422 ? await look() : undefined;
      if (there !== undefined) return there;
      throw refused("POST", `${base}/git/refs`, answer);
    },

    /** Creates the GitHub release of a tag that exists. */
    async createGitHubRelease(
      content: GitHubReleaseContent,
    ): Promise<GitHubRelease> {
      const { tag, notes, make_latest } = content;
      // Without target_commitish. GitHub ignores it if the tag exists, but may ask for the
      // permission to change workflows because of it, which GITHUB_TOKEN cannot have.
      const body = {
        tag_name: tag,
        name: tag,
        body: notes,
        draft: false,
        make_latest,
      };
      const look = () => gitHubReleaseOf(tag);
      const answer = await send("POST", "releases", body, look);
      if ("found" in answer) return answer.found;
      const url = `${base}/releases`;
      if (answer.status === 201)
        return asGitHubRelease(url, answer.json, {
          method: "POST",
          unclear: true,
        });
      const there = answer.status === 422 ? await look() : undefined;
      if (there !== undefined) return there;
      throw refused("POST", url, answer);
    },

    /** Gives notes to a GitHub release that has none. */
    async addNotes(
      page: GitHubRelease,
      { tag, notes, make_latest }: GitHubReleaseContent,
    ): Promise<GitHubRelease> {
      const path = `releases/${page.id}`;
      const body = { body: notes, make_latest };
      const answer = await send("PATCH", path, body, async () => {
        const found = await gitHubReleaseOf(tag);
        return found?.body.trim() ? found : undefined;
      });
      if ("found" in answer) return answer.found;
      if (answer.status !== 200)
        throw refused("PATCH", `${base}/${path}`, answer);
      return { ...page, body: notes };
    },

    /** The login that the token belongs to. Only GraphQL tells it for the token of a job. */
    async viewer(): Promise<string> {
      // On GitHub Enterprise Server, the addresses end in /api/v3 and /api/graphql.
      const address = `${url.replace(/\/v3$/, "")}/graphql`;
      const body = { query: "{ viewer { login } }" };
      const answer = (await writeJson(
        { method: "POST", url: address, token, accept, body },
        // This changes nothing, so it can be sent again and nobody has to look.
        async () => undefined,
      )) as Answer;
      if (answer.status !== 200) throw refused("POST", address, answer);
      const { login } = Object(Object(Object(answer.json).data).viewer);
      if (typeof login !== "string")
        throw new RequestFailed(address, "the answer has no login");
      return login;
    },

    /**
     * One page of the comments on a pull request, oldest first. It has fewer than
     * COMMENTS_PER_PAGE entries only if it is the last one.
     */
    comments(number: number, page: number): Promise<unknown[]> {
      const paging = `per_page=${COMMENTS_PER_PAGE}&page=${page}`;
      return list(`issues/${number}/comments?${paging}`);
    },

    /** `look` finds the comment if it is there already. */
    async addComment(
      number: number,
      body: string,
      look: () => Promise<object | undefined>,
    ): Promise<void> {
      const path = `issues/${number}/comments`;
      const answer = await send("POST", path, { body }, look);
      if (!("found" in answer) && answer.status !== 201)
        throw refused("POST", `${base}/${path}`, answer);
    },

    async changeComment(id: number, body: string): Promise<void> {
      const path = `issues/comments/${id}`;
      // Writing the same text again changes nothing, so nobody has to look.
      const answer = await send("PATCH", path, { body }, async () => undefined);
      if (!("found" in answer) && answer.status !== 200)
        throw refused("PATCH", `${base}/${path}`, answer);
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

function asGitHubRelease(
  address: string,
  json: unknown,
  details?: { method: string; unclear: boolean },
): GitHubRelease {
  const { id, html_url: url, body } = Object(json);
  if (typeof id !== "number" || typeof url !== "string")
    throw new RequestFailed(
      address,
      "the answer is not a GitHub release",
      undefined,
      details,
    );
  return { id, url, body: typeof body === "string" ? body : "" };
}

/** A final answer to a write that did not do it, with the reason that GitHub gives. */
function refused(
  method: Write["method"],
  address: string,
  { status, json }: Answer,
): RequestFailed {
  const { message } = Object(json);
  const reason =
    typeof message === "string"
      ? `${status}, ${message.trim().replace(/\s+/g, " ").slice(0, 300)}`
      : String(status);
  return new RequestFailed(address, reason, status, { method });
}
