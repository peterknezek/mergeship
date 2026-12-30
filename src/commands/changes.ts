import type { AuthoredCommit, Git } from "../adapters/git.ts";
import { COMMITS_PER_PAGE, openGitHub } from "../adapters/github.ts";
import { RequestFailed } from "../adapters/http.ts";
import { parse } from "../core/commit.ts";
import { authorLogins, pullRequestOf } from "../core/pull-request.ts";
import { classify, type Range } from "../core/range.ts";
import type { Change } from "../core/schema.ts";
import { printable } from "../core/text.ts";
import type { Log } from "./log.ts";
import type { Platform } from "./platform.ts";

/** Limits for a first release with a long history. A job may send 1,000 requests an hour. */
const MAX_PULL_REQUESTS = 300;
const MAX_PAGES = 10;
const AT_ONCE = 8;

/** The commits reachable from `to` but not from `from`. */
export interface Span {
  /** Missing before the first release. */
  from: string | undefined;
  to: string;
}

export interface Changes {
  span: Span;
  /** All of them, oldest first. */
  commits: Change[];
  range: Range<Change>;
  /** Without the skipped and the reverted ones, oldest first. */
  remaining: Change[];
}

/** Reads the commits of a release, or of what could become one. */
export async function readChanges(git: Git, span: Span): Promise<Changes> {
  return changesOf(span, await git.commits(span));
}

/** `found` must be oldest first. */
export function changesOf(span: Span, found: AuthoredCommit[]): Changes {
  const commits = found.map((commit) => ({ ...commit, ...parse(commit) }));
  const range = classify(commits);
  const leftOut = new Set([...range.reverted, ...range.skipped]);
  const remaining = commits.filter((commit) => !leftOut.has(commit));
  return { span, commits, range, remaining };
}

/**
 * Fills in the logins and pull requests of the remaining commits. They are only an extra, so
 * without a token nothing happens, and a failure is a warning.
 */
export async function addPullRequests(
  { span, remaining }: Changes,
  { apiUrl, token, repository }: Platform["github"],
  log: Log,
): Promise<void> {
  if (token === undefined || repository === undefined) return;
  const github = openGitHub({ url: apiUrl, token, repository });

  async function addLogins() {
    const bySha = new Map(remaining.map((commit) => [commit.sha, commit]));
    for (let page = 1; page <= MAX_PAGES; page++) {
      const commits = await github.commits(span, page);
      for (const [sha, login] of authorLogins(commits)) {
        const commit = bySha.get(sha);
        if (commit) commit.login = login;
      }
      if (commits.length < COMMITS_PER_PAGE) return;
    }
  }

  // The newest ones, if there are too many.
  const waiting = remaining.slice(-MAX_PULL_REQUESTS);
  async function addPulls() {
    for (let commit = waiting.pop(); commit; commit = waiting.pop()) {
      const answer = await github.pullRequests(commit.sha);
      const pull = pullRequestOf(commit, answer);
      if (pull) commit.pull = pull;
    }
  }

  try {
    await addLogins();
    await Promise.all(Array.from({ length: AT_ONCE }, addPulls));
  } catch (error) {
    if (!(error instanceof RequestFailed)) throw error;
    // Stops the others.
    waiting.length = 0;
    log.warn(
      `Some pull request data is missing in the plan and the notes. ${printable(error.message)}`,
    );
  }
}
