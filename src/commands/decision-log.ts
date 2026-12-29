import type { Bump } from "../core/bump.ts";
import { ignoresSkipMarker } from "../core/commit.ts";
import type { ParsedCommit } from "../core/schema.ts";
import { printable } from "../core/text.ts";
import type { NextRelease, Release } from "../core/version.ts";
import type { Changes } from "./changes.ts";
import type { FoundRelease } from "./last-release.ts";
import type { Log } from "./log.ts";

/** Shows how the next version was decided. */
export function logDecision(
  { last, lastHasTag }: FoundRelease,
  { commits, range }: Changes,
  { bump, next }: { bump: Bump; next: NextRelease | undefined },
  log: Log,
): void {
  const lines = commits.map(describe);
  log.info(
    `last release  ${last ? `${printable(last.tag)} (${count(commits.length)} ago${lastHasTag ? "" : ", not tagged"})` : "none"}`,
  );
  log.info(`commits       ${lines.join(`\n${" ".repeat(14)}`) || "none"}`);
  log.info(`bump          ${bump}`);
  log.info(`next version  ${next?.version ?? "none"}`);

  warnAbout(range.ignored, "not conventional and ignored", log);
  warnAbout(
    range.counted.filter(ignoresSkipMarker),
    "breaking, so the skip marker is ignored",
    log,
  );
}

export function whyNoRelease(
  { commits, range: { reverted, skipped } }: Changes,
  last: Release | undefined,
): string {
  const since = last ? ` since ${printable(last.tag)}` : "";
  if (commits.length === 0) return `No release: there are no commits${since}.`;
  const leftOut = new Map<ParsedCommit, string>([
    ...reverted.map((commit) => [commit, "reverted"] as const),
    ...skipped.map((commit) => [commit, "skipped"] as const),
  ]);
  const types = new Set(
    commits.map(
      (commit) => leftOut.get(commit) ?? commit.type ?? "not conventional",
    ),
  );
  const verb = commits.length === 1 ? "is" : "are";
  return `No release: the ${count(commits.length)}${since} ${verb} ${[...types].join(", ")}. This is not an error.`;
}

function count(commits: number): string {
  return commits === 1 ? "1 commit" : `${commits} commits`;
}

/**
 * Starts with the SHA, because a line must not start with text from a commit. The commit that a
 * squash merge will make has none yet.
 */
function describe(commit: ParsedCommit): string {
  return `${commit.sha.slice(0, 7) || "PR title"} ${printable(commit.header)}`;
}

function warnAbout(commits: ParsedCommit[], are: string, log: Log): void {
  if (commits.length === 0) return;
  const verb = commits.length === 1 ? "is" : "are";
  log.warn(
    [`${count(commits.length)} ${verb} ${are}:`, ...commits.map(describe)].join(
      "\n  ",
    ),
  );
}
