import { withoutPullRequest, withoutSkipMarker } from "./commit.ts";
import type { ParsedCommit } from "./schema.ts";

/** The commits since the last release. Each one is in exactly one group, oldest first. */
export interface Range<C extends ParsedCommit = ParsedCommit> {
  /** Decides the bump. */
  counted: C[];
  /** Both halves of every revert pair. */
  reverted: C[];
  skipped: C[];
  /** Not conventional, and neither a revert nor breaking. */
  ignored: C[];
}

/** `commits` must be oldest first. */
export function classify<C extends ParsedCommit>(commits: C[]): Range<C> {
  const paired = revertPairs(commits);
  const range: Range<C> = {
    counted: [],
    reverted: [],
    skipped: [],
    ignored: [],
  };
  for (const commit of commits) {
    // Pairs come first: a skipped revert must still cancel the commit it reverts.
    if (paired.has(commit)) range.reverted.push(commit);
    else if (commit.skip) range.skipped.push(commit);
    else if (commit.conventional || commit.revert || commit.breaking)
      range.counted.push(commit);
    else range.ignored.push(commit);
  }
  return range;
}

/**
 * Pairs each revert with the newest earlier commit that matches. Going from the newest revert to
 * the oldest makes a revert of a revert cancel the first revert and keep the original commit.
 */
function revertPairs(commits: ParsedCommit[]): Set<ParsedCommit> {
  const paired = new Set<ParsedCommit>();
  for (const [index, commit] of [...commits.entries()].reverse()) {
    if (!commit.revert || paired.has(commit)) continue;
    const free = commits.slice(0, index).filter((other) => !paired.has(other));
    const target = revertedBy(commit, commit.revert, free);
    if (target) paired.add(commit).add(target);
  }
  return paired;
}

/** The newest of the earlier commits that a revert can mean, by the best clue that it gives. */
function revertedBy(
  { type }: ParsedCommit,
  { sha, pr, header }: NonNullable<ParsedCommit["revert"]>,
  earlier: ParsedCommit[],
): ParsedCommit | undefined {
  if (sha) return earlier.findLast((commit) => commit.sha.startsWith(sha));

  // A commit with another number is a pull request that was not reverted.
  const groups =
    pr === undefined
      ? [earlier]
      : [pr, undefined].map((number) =>
          earlier.filter((commit) => commit.pr === number),
        );
  const quoted = [header];
  // `revert: …` has no quotes to tell GitHub's added number from the original's own.
  if (type === "revert") quoted.push(withoutPullRequest(header));
  for (const group of groups) {
    const headers = group.map((commit) => withoutSkipMarker(commit.header));
    // GitHub's button quotes the title of the pull request, which has no number.
    for (const known of [headers, headers.map(withoutPullRequest)]) {
      const index = known.findLastIndex((header) => quoted.includes(header));
      if (index !== -1) return group[index];
    }
  }
  return undefined;
}
