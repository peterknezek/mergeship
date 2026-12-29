import type { ParsedCommit } from "./schema.ts";

export type Bump = "major" | "minor" | "patch" | "none";

const HIGHEST_FIRST: Bump[] = ["major", "minor", "patch"];

function bumpOf(commit: ParsedCommit): Bump {
  if (commit.breaking) return "major";
  // Its pair would have been removed, so the reverted commit is already released.
  if (commit.revert) return "patch";
  switch (commit.type) {
    case "feat":
      return "minor";
    case "fix":
    case "perf":
      return "patch";
    default:
      return "none";
  }
}

/** The highest bump of all commits. Leave out the ones that do not count, see `classify`. */
export function bumpFor(commits: ParsedCommit[]): Bump {
  const bumps = new Set(commits.map(bumpOf));
  return HIGHEST_FIRST.find((bump) => bumps.has(bump)) ?? "none";
}
