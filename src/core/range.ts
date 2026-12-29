import { withoutPullRequest, withoutSkipMarker } from "./commit.ts";
import type { ParsedCommit } from "./schema.ts";

/** The commits since the last release. Each one is in exactly one group, oldest first. */
export interface Range<C extends ParsedCommit = ParsedCommit> {
  /** Decides the bump. */
  counted: C[];
  /** Both halves of every revert pair. */
  reverted: C[];
  skipped: C[];
  /** Not conventional. */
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
    else if (commit.conventional || commit.revert) range.counted.push(commit);
    else range.ignored.push(commit);
  }
  return range;
}

/**
 * Pairs each revert with the newest earlier commit that matches. Going from the newest revert to
 * the oldest makes a revert of a revert cancel the first revert and keep the original commit.
 */
function revertPairs(commits: ParsedCommit[]): Set<ParsedCommit> {
  const headers = commits.map(({ header }) => withoutSkipMarker(header));
  const paired = new Set<ParsedCommit>();
  for (const [index, commit] of [...commits.entries()].reverse()) {
    if (!commit.revert || paired.has(commit)) continue;
    const target = commits.findLast(
      (earlier, i) =>
        i < index &&
        !paired.has(earlier) &&
        isRevertOf(commit, earlier, headers[i] as string),
    );
    if (target) paired.add(commit).add(target);
  }
  return paired;
}

function isRevertOf(
  { type, revert }: ParsedCommit,
  earlier: ParsedCommit,
  earlierHeader: string,
): boolean {
  if (revert?.sha) return earlier.sha.startsWith(revert.sha);
  return (
    earlierHeader === revert?.header ||
    // `revert: …` has no quotes to tell GitHub's added number from the original's own.
    (type === "revert" &&
      earlierHeader === withoutPullRequest(revert?.header ?? ""))
  );
}
