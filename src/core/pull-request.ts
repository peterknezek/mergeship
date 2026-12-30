import type { PullRequest } from "./schema.ts";

/**
 * Reads what the GitHub API says about commits. The texts come from anyone who can open a pull
 * request.
 */

/** A login can get into the notes, so it must be nothing but a name. */
const LOGIN = /^[\w-]+(?:\[bot\])?$/;

/** The login of the author in GitHub's description of a commit, by SHA. */
export function authorLogins(commits: unknown[]): Map<string, string> {
  return new Map(
    commits.flatMap((commit) => {
      const { sha, author } = Object(commit);
      const { login } = Object(author);
      return typeof login === "string" && LOGIN.test(login)
        ? [[sha, login] as const]
        : [];
    }),
  );
}

/**
 * The merged pull request that brought a commit. The number in the commit's header decides only
 * between several, because anyone can write a number there.
 */
export function pullRequestOf(
  { pr }: { pr?: number },
  answer: unknown[],
): PullRequest | undefined {
  const merged = answer.flatMap(read);
  return merged.find(({ number }) => number === pr) ?? merged[0];
}

function read(pull: unknown): PullRequest[] {
  const {
    number,
    title,
    body,
    labels,
    html_url: url,
    merged_at,
  } = Object(pull);
  if (!merged_at) return [];
  if (!Number.isSafeInteger(number)) return [];
  if (typeof title !== "string" || typeof url !== "string") return [];
  return [
    {
      number,
      title,
      body: typeof body === "string" ? body : "",
      labels: (Array.isArray(labels) ? labels : [])
        .map((label) => Object(label).name)
        .filter((name) => typeof name === "string"),
      url,
    },
  ];
}
