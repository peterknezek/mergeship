/**
 * Stands in for the GitHub API and the npm registry, both at the same address.
 *
 *   const server = startServer();
 *   server.reset({ npm: { pkg: { "1.0.0": { gitHead } } } });   // set the state
 *   server.fail("GET /pkg", 503, { times: 1 });                  // inject a failure
 *   await mergeshipAt(server, folder, "plan", "--dry-run");
 *   expect(server.writes).toEqual([]);                           // read what was written
 *
 * A request it does not know gets a 501, so add a route here when a command needs a new one.
 * `main.ts` starts it on its own.
 */

/** Versions of one package, with the fields of their registry entries. */
export type Versions = Record<string, Record<string, unknown>>;

export interface GitHubRelease {
  id: number;
  tag_name: string;
  name: string;
  body: string;
  draft: boolean;
  html_url: string;
  /** As it was last written. Without it, the release may be the latest one. */
  make_latest?: string;
  /** File name to content. Anyone can download them, as from a public repository. */
  assets?: Record<string, string | Uint8Array<ArrayBuffer>>;
  /** The assets whose upload broke off. */
  broken?: string[];
}

export interface Commit {
  sha: string;
  /** Who GitHub knows as the author. */
  login?: string;
  /** What the pull requests endpoint answers for this commit. */
  pulls?: Record<string, unknown>[];
}

export interface Comment {
  id: number;
  body: string;
  user: { login: string };
}

export interface Repository {
  default_branch: string;
  /** Oldest first, on one line of history. */
  commits?: Commit[];
  /** Branch name to commit. Without it, the default branch is on the newest commit. */
  branches?: Record<string, string>;
  /** Tag name to commit, or to an annotated tag object. */
  tags?: Record<string, string>;
  /** Annotated tag object to commit. */
  annotated?: Record<string, string>;
  releases?: GitHubRelease[];
  /** Number of an issue or a pull request to its comments, oldest first. */
  comments?: Record<string, Comment[]>;
}

/**
 * An HTTP status, an answer that never comes, GitHub's answer when the limit is used up, or a
 * request that is carried out although its answer is a 502.
 */
export type Answer =
  | number
  | "timeout"
  | "lost"
  | "rate limit"
  | { status: number; headers?: Record<string, string>; body?: unknown };

export interface Failure {
  /** Method and decoded path, such as `GET /@scope/name`. A `*` at the end matches any rest. */
  request: string;
  answer: Answer;
  /** How many requests fail before it works again. Without it, all of them. */
  times?: number;
}

export interface Trusted {
  /** The packages that trust the workflow. */
  packages: string[];
  /** What the ID token says about the workflow, such as `repository_visibility`. */
  claims?: Record<string, unknown>;
  /** What the registry answers when it is asked who can see the package. Default: not everyone. */
  publicPackage?: boolean;
}

/** Plain data, so that it can also come from a JSON file. */
export interface State {
  /** Package name to versions. */
  npm?: Record<string, Versions>;
  /**
   * Package name to the versions that its document does not show yet, because it comes from a
   * cache. The dist-tags know them.
   */
  stale?: Record<string, string[]>;
  /**
   * Package name to its dist-tags, or null for a registry without that endpoint. Without an entry,
   * `latest` is the version that was published last.
   */
  distTags?: Record<string, Record<string, string> | null>;
  /** `name@version` to the answer of the attestations endpoint. */
  attestations?: Record<string, unknown>;
  /** The tokens the registry accepts. Without it, any token. */
  npmTokens?: string[];
  /** Trusted publishing: who may exchange an ID token of GitHub for a token of the registry. */
  trusted?: Trusted;
  /** `owner/repo` to repository. */
  github?: Record<string, Repository>;
  /** Who the GitHub token belongs to. Without it, the token of GitHub Actions. */
  viewer?: string;
  failures?: Failure[];
}

export interface Recorded {
  method: string;
  /** Decoded, so a scoped package is `/@scope/name`. */
  path: string;
  token?: string;
  body?: unknown;
}

export interface ServerOptions {
  port?: number;
  host?: string;
  state?: State;
  onWrite?(write: Recorded): void;
}

export type LocalServer = ReturnType<typeof startServer>;

export function startServer({
  port = 0,
  host = "127.0.0.1",
  state: initial = {},
  onWrite,
}: ServerOptions = {}) {
  let state = structuredClone(initial);
  const requests: Recorded[] = [];

  function fail(
    request: string,
    answer: Answer,
    { times }: { times?: number } = {},
  ): void {
    state.failures ??= [];
    state.failures.push({
      request,
      answer,
      ...(times !== undefined && { times }),
    });
  }

  function takeFailure(request: string): Answer | undefined {
    const failure = state.failures?.find(
      ({ request: pattern, times = 1 }) =>
        times > 0 &&
        (pattern.endsWith("*")
          ? request.startsWith(pattern.slice(0, -1))
          : request === pattern),
    );
    if (failure?.times !== undefined) failure.times--;
    return failure?.answer;
  }

  const server = Bun.serve({
    port,
    hostname: host,
    // An answer that never comes must not end in a closed connection.
    idleTimeout: 0,
    async fetch(request) {
      const { method, headers } = request;
      const { pathname, origin, searchParams } = new URL(request.url);
      const path = decodeURIComponent(pathname);
      const token = headers.get("authorization")?.replace(/^Bearer /, "");
      const text = await request.text();
      const recorded: Recorded = {
        method,
        path,
        ...(token && { token }),
        ...(text && { body: parse(text) }),
      };
      requests.push(recorded);
      if (isWrite(recorded)) onWrite?.(recorded);

      const failure = takeFailure(`${method} ${path}`);
      if (failure !== undefined && failure !== "lost")
        return answerWith(failure);
      const answer =
        gitHub(state, recorded, origin, searchParams) ??
        download(state, recorded) ??
        trustedPublishing(state, recorded, searchParams) ??
        npm(state, recorded) ??
        json(501, { message: `The local server has no ${method} ${path}` });
      return failure === "lost" ? answerWith(502) : answer;
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    /** Every request since the last reset, oldest first. */
    requests: requests as readonly Recorded[],
    /** Every request that could change something, also one that was refused. */
    get writes(): Recorded[] {
      return requests.filter(isWrite);
    },
    /** What there is now, including what was written. */
    get state(): Readonly<State> {
      return state;
    },
    /** Starts again from this state, with no failures and nothing recorded. */
    reset(next: State = {}): void {
      state = structuredClone(next);
      requests.length = 0;
    },
    fail,
    stop: () => server.stop(true),
  };
}

function isWrite({ method, path, body }: Recorded): boolean {
  // GraphQL sends a question with POST too.
  if (path === "/graphql") return !/^\s*(?:query\b|{)/.test(queryOf(body));
  return method !== "GET" && method !== "HEAD";
}

function queryOf(body: unknown): string {
  return String(Object(body).query);
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function json(status: number, body: unknown, headers = {}): Response {
  return Response.json(body, { status, headers });
}

function answerWith(
  answer: Exclude<Answer, "lost">,
): Response | Promise<Response> {
  if (answer === "timeout") return new Promise(() => {});
  if (answer === "rate limit") {
    const reset = Math.floor(Date.now() / 1000) + 3600;
    return json(
      403,
      { message: "API rate limit exceeded" },
      { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) },
    );
  }
  const { status, headers, body } =
    typeof answer === "number" ? { status: answer } : answer;
  return json(status, body ?? { message: "Injected failure" }, headers);
}

const missing = () => json(404, { message: "Not Found" });

/** Answers a request to the GitHub API, or nothing if it is not one. */
function gitHub(
  state: State,
  { method, path, token, body }: Recorded,
  origin: string,
  query: URLSearchParams,
): Response | undefined {
  const { viewer = "github-actions[bot]" } = state;
  if (method === "POST" && path === "/graphql") {
    if (!token) return json(401, { message: "Requires authentication" });
    return /^(?:query)?\s*{\s*viewer\s*{\s*login\s*}\s*}$/.test(queryOf(body))
      ? json(200, { data: { viewer: { login: viewer } } })
      : undefined;
  }
  const [, name, rest = ""] =
    /^\/repos\/([^/]+\/[^/]+)(?:\/(.+))?$/.exec(path) ?? [];
  if (name === undefined) return undefined;
  const repository = state.github?.[name];
  if (!repository) return missing();
  if (method !== "GET" && !token)
    return json(401, { message: "Requires authentication" });

  repository.tags ??= {};
  repository.releases ??= [];
  const { tags, releases } = repository;
  const [, tag] = /^git\/ref\/tags\/(.+)$/.exec(rest) ?? [];
  const [, released] = /^releases\/tags\/(.+)$/.exec(rest) ?? [];
  const [, id] = /^releases\/(\d+)$/.exec(rest) ?? [];
  const assetId = (file: string) => Bun.hash.crc32(file);
  const asPage = ({ assets = {}, broken = [], ...release }: GitHubRelease) => ({
    ...release,
    upload_url: `${origin}/repos/${name}/releases/${release.id}/assets{?name,label}`,
    assets: Object.keys(assets).map((file) => ({
      id: assetId(file),
      name: file,
      state: broken.includes(file) ? "starter" : "uploaded",
      browser_download_url: `${origin}/${name}/releases/download/${release.tag_name}/${file}`,
    })),
  });
  const asRef = (tag: string) => ({
    ref: `refs/tags/${tag}`,
    object: {
      type: repository.annotated?.[tags[tag] ?? ""] ? "tag" : "commit",
      sha: tags[tag],
    },
  });

  if (method === "GET" && rest === "")
    return json(200, {
      full_name: name,
      default_branch: repository.default_branch,
    });
  if (method === "GET") {
    const found = commits(repository, rest, query);
    if (found) return found;
  }
  const commented = comments(repository, {
    method,
    rest,
    body,
    query,
    login: viewer,
  });
  if (commented) return commented;
  if (method === "GET" && tag !== undefined)
    return tags[tag] ? json(200, asRef(tag)) : missing();
  const [, object] = /^git\/tags\/(.+)$/.exec(rest) ?? [];
  if (method === "GET" && object !== undefined) {
    const sha = repository.annotated?.[object];
    return sha ? json(200, { object: { type: "commit", sha } }) : missing();
  }
  if (method === "POST" && rest === "git/refs") {
    const { ref, sha } = body as { ref: string; sha: string };
    const created = ref.replace(/^refs\/tags\//, "");
    if (tags[created])
      return json(422, { message: "Reference already exists" });
    tags[created] = sha;
    return json(201, asRef(created));
  }
  const [, matching] = /^git\/matching-refs\/tags\/(.+)$/.exec(rest) ?? [];
  if (method === "GET" && matching !== undefined)
    return json(
      200,
      Object.keys(tags)
        .filter((tag) => tag.startsWith(matching))
        .map(asRef),
    );
  const [, moved] = /^git\/refs\/tags\/(.+)$/.exec(rest) ?? [];
  if (method === "PATCH" && moved !== undefined) {
    const { sha, force } = body as { sha: string; force?: boolean };
    if (!tags[moved]) return json(422, { message: "Reference does not exist" });
    if (force !== true)
      return json(422, { message: "Update is not a fast forward" });
    tags[moved] = sha;
    return json(200, asRef(moved));
  }
  const [, tagged] = /^commits\/tags\/(.+)$/.exec(rest) ?? [];
  if (method === "GET" && tagged !== undefined) {
    const sha = tags[tagged];
    return sha
      ? json(200, { sha: repository.annotated?.[sha] ?? sha })
      : missing();
  }
  const [, uploadedTo] = /^releases\/(\d+)\/assets$/.exec(rest) ?? [];
  if (method === "POST" && uploadedTo !== undefined) {
    const release = releases.find(({ id }) => String(id) === uploadedTo);
    const file = query.get("name");
    if (!release || !file) return missing();
    release.assets ??= {};
    if (file in release.assets)
      return json(422, { errors: [{ code: "already_exists" }] });
    release.assets[file] = String(body);
    return json(201, { id: assetId(file), name: file, state: "uploaded" });
  }
  const [, asset] = /^releases\/assets\/(\d+)$/.exec(rest) ?? [];
  if (method === "DELETE" && asset !== undefined) {
    for (const release of releases)
      for (const file of Object.keys(release.assets ?? {}))
        if (String(assetId(file)) === asset) {
          delete release.assets?.[file];
          release.broken = (release.broken ?? []).filter(
            (name) => name !== file,
          );
          return new Response(null, { status: 204 });
        }
    return missing();
  }
  if (method === "GET" && rest === "releases")
    return json(200, pageOf(releases.map(asPage), query));
  if (method === "GET" && rest === "releases/latest") {
    const latest = releases.findLast(
      ({ draft, make_latest }) => !draft && make_latest !== "false",
    );
    return latest ? json(200, latest) : missing();
  }
  if (method === "GET" && released !== undefined) {
    const found = releases.find(
      ({ tag_name, draft }) => tag_name === released && !draft,
    );
    return found ? json(200, asPage(found)) : missing();
  }
  if (method === "GET" && rest === "tags") {
    const all = Object.entries(tags).map(([name, sha]) => ({
      name,
      commit: { sha: repository.annotated?.[sha] ?? sha },
    }));
    return json(200, pageOf(all, query));
  }
  if (method === "POST" && rest === "releases") {
    const fields = body as Partial<GitHubRelease> & { tag_name: string };
    const taken = releases.some(
      ({ tag_name, draft }) => tag_name === fields.tag_name && !draft,
    );
    if (taken) return json(422, { message: "Validation Failed" });
    const release: GitHubRelease = {
      name: fields.tag_name,
      body: "",
      draft: false,
      ...fields,
      id: releases.length + 1,
      html_url: `${origin}/${name}/releases/tag/${fields.tag_name}`,
    };
    releases.push(release);
    return json(201, release);
  }
  if (method === "PATCH" && id !== undefined) {
    const release = releases.find((release) => String(release.id) === id);
    return release
      ? json(200, Object.assign(release, body as object))
      : missing();
  }
  return undefined;
}

function pageOf<T>(list: T[], query: URLSearchParams): T[] {
  const size = Number(query.get("per_page") ?? 30);
  const start = (Number(query.get("page") ?? 1) - 1) * size;
  return list.slice(start, start + size);
}

/** Answers the download of an asset of a GitHub release, or nothing if it is not one. */
function download(
  state: State,
  { method, path }: Recorded,
): Response | undefined {
  const [, name, tag, file] =
    /^\/([^/]+\/[^/]+)\/releases\/download\/([^/]+)\/([^/]+)$/.exec(path) ?? [];
  if (method !== "GET" || name === undefined) return undefined;
  const content = state.github?.[name]?.releases?.find(
    ({ tag_name }) => tag_name === tag,
  )?.assets?.[file ?? ""];
  return content === undefined ? missing() : new Response(content);
}

/** Answers a request about the comments of a pull request, or nothing if it is not one. */
function comments(
  repository: Repository,
  request: {
    method: string;
    rest: string;
    body: unknown;
    query: URLSearchParams;
    login: string;
  },
): Response | undefined {
  const { method, rest, query, login } = request;
  repository.comments ??= {};
  const all = Object.values(repository.comments).flat();
  const { body } = Object(request.body);
  const tooLong = json(422, { message: "Body is too long" });
  const [, number] = /^issues\/(\d+)\/comments$/.exec(rest) ?? [];
  if (number !== undefined && method === "GET") {
    return json(200, pageOf(repository.comments[number] ?? [], query));
  }
  if (number !== undefined && method === "POST") {
    if (body.length > 65_536) return tooLong;
    const id = Math.max(0, ...all.map(({ id }) => id)) + 1;
    const comment = { id, body, user: { login } };
    repository.comments[number] ??= [];
    repository.comments[number].push(comment);
    return json(201, comment);
  }
  const [, id] = /^issues\/comments\/(\d+)$/.exec(rest) ?? [];
  if (id === undefined || method !== "PATCH") return undefined;
  const comment = all.find((comment) => String(comment.id) === id);
  if (!comment) return missing();
  if (body.length > 65_536) return tooLong;
  return json(200, Object.assign(comment, { body }));
}

/** Answers a request about commits, or nothing if it is not one. */
function commits(
  { commits: all = [], branches = {}, default_branch }: Repository,
  rest: string,
  query: URLSearchParams,
): Response | undefined {
  const heads = { [default_branch]: all.at(-1)?.sha, ...branches };
  const upTo = (ref = "") => {
    const sha = heads[ref] ?? ref;
    return all.slice(0, all.findIndex((commit) => commit.sha === sha) + 1);
  };
  const page = (list: Commit[]) =>
    pageOf(list, query).map(({ sha, login }) => ({
      sha,
      author: login ? { login } : null,
    }));

  if (rest === "commits") {
    const list = upTo(query.get("sha") ?? "").reverse();
    return list.length > 0 ? json(200, page(list)) : missing();
  }
  const [, base, head] = /^compare\/(.+)\.\.\.(.+)$/.exec(rest) ?? [];
  if (base !== undefined) {
    const [before, after] = [upTo(base), upTo(head)];
    const ahead = after.length - before.length;
    const status = ahead > 0 ? "ahead" : ahead < 0 ? "behind" : "identical";
    return before.length > 0 && after.length > 0
      ? json(200, { status, commits: page(after.slice(before.length)) })
      : missing();
  }
  const [, sha] = /^commits\/([^/]+)\/pulls$/.exec(rest) ?? [];
  if (sha === undefined) return undefined;
  const commit = all.find((commit) => commit.sha === sha);
  return commit ? json(200, commit.pulls ?? []) : missing();
}

/** Authorizes a request for an ID token, as ACTIONS_ID_TOKEN_REQUEST_TOKEN. */
export const ID_REQUEST_TOKEN = "id-request-token";
/** What the registry gives for the ID token of a trusted workflow. */
export const EXCHANGED_TOKEN = "exchanged-token";

/** Stands in for GitHub's ID token service, at `/id-token`, and the exchange on the registry. */
function trustedPublishing(
  { trusted }: State,
  { method, path, token }: Recorded,
  query: URLSearchParams,
): Response | undefined {
  const part = (content: object) =>
    Buffer.from(JSON.stringify(content)).toString("base64url");
  const idToken = (aud: string | null) =>
    [part({ alg: "none" }), part({ ...trusted?.claims, aud }), "x"].join(".");

  if (method === "GET" && path === "/id-token")
    return trusted && token === ID_REQUEST_TOKEN
      ? json(200, { value: idToken(query.get("audience")) })
      : json(401, { message: "Unauthorized" });
  const [, name] =
    /^\/-\/npm\/v1\/oidc\/token\/exchange\/package\/(.+)$/.exec(path) ?? [];
  if (method !== "POST" || name === undefined) return undefined;
  if (token !== idToken("npm:127.0.0.1"))
    return json(401, { message: "Invalid ID token" });
  return trusted?.packages.includes(name)
    ? json(201, { token: EXCHANGED_TOKEN })
    : json(404, { message: "OIDC token exchange error - package not found" });
}

/** Answers a request to the registry, or nothing if it is not one. */
function npm(
  state: State,
  { method, path, token, body }: Recorded,
): Response | undefined {
  const accepted =
    token !== undefined &&
    ((state.npmTokens?.includes(token) ?? true) ||
      (state.trusted !== undefined && token === EXCHANGED_TOKEN));
  if (method === "GET" && path === "/-/whoami")
    return accepted
      ? json(200, { username: "octocat" })
      : json(401, { message: "Unauthorized" });

  const [, attested] = /^\/-\/npm\/v1\/attestations\/(.+)$/.exec(path) ?? [];
  if (method === "GET" && attested !== undefined) {
    const found = state.attestations?.[attested];
    return found ? json(200, found) : missing();
  }

  // Without this, npm would ask for provenance, which needs the real Sigstore.
  if (method === "GET" && /^\/-\/package\/.+\/visibility$/.test(path))
    return json(200, { public: state.trusted?.publicPackage ?? false });

  const [, listed] = /^\/-\/package\/(.+)\/dist-tags$/.exec(path) ?? [];
  if (method === "GET" && listed !== undefined) {
    const latest = Object.keys(state.npm?.[listed] ?? {}).at(-1);
    const tags = state.distTags?.[listed] ?? (latest && { latest });
    return tags && state.distTags?.[listed] !== null
      ? json(200, tags)
      : missing();
  }

  const [, name, version] =
    /^\/((?:@[^/]+\/)?[^/@-][^/]*)(?:\/([^/]+))?$/.exec(path) ?? [];
  if (name === undefined) return undefined;
  const entries = Object.entries(state.npm?.[name] ?? {}).map(
    ([version, fields]) => [version, { name, version, ...fields }],
  );
  const versions = Object.fromEntries(entries);
  if (method === "GET" && version !== undefined)
    return versions[version] ? json(200, versions[version]) : missing();
  if (method === "GET") {
    const shown = entries.filter(
      ([version]) => !state.stale?.[name]?.includes(version as string),
    );
    const hidden = shown.length === 0 && entries.length > 0;
    return state.npm?.[name] && !hidden
      ? json(200, {
          name,
          "dist-tags": { latest: shown.at(-1)?.[0] },
          versions: Object.fromEntries(shown),
        })
      : missing();
  }
  if (method === "PUT" && version === undefined) {
    if (!accepted) return json(401, { message: "Unauthorized" });
    const uploaded = (body as { versions: Versions }).versions;
    if (Object.keys(uploaded).some((version) => versions[version]))
      return json(403, {
        message: "You cannot publish over the previously published versions",
      });
    state.npm = {
      ...state.npm,
      [name]: { ...state.npm?.[name], ...uploaded },
    };
    return json(200, { success: true });
  }
  return undefined;
}
