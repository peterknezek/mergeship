import type { ParsedCommit, RawCommit } from "./schema.ts";

const HEADER =
  /^(?<type>[a-z]+)(?:\((?<scope>[^()\r\n]+)\))?(?<bang>!)?: (?<subject>[^\n]+)$/;
/** The number after the quotes is the one GitHub gives the revert itself. */
const REVERT_HEADER = /^Revert "(?<header>[^\n]+)"(?: \(#\d+\))?$/;
/** Newer git writes `Reapply "x"` where it used to write `Revert "Revert "x""`. */
const REAPPLY_HEADER = /^Reapply (?<quoted>"[^\n]+")(?: \(#\d+\))?$/;
const REVERTED_SHA = /This reverts commit ([0-9a-f]{7,64})\./;
/** GitHub's revert button writes it on a line of its own. */
const REVERTED_PULL_REQUEST = /^Reverts (?:[\w.-]+\/[\w.-]+)?#(\d+)[ \t]*\r?$/m;
const PULL_REQUEST = / \(#(\d+)\)$/;
const SKIP_MARKER = / ?\[(?:skip release|release skip)\]/gi;
/**
 * One paragraph can hold several. As a bullet, which GitHub makes of each commit in a squash merge,
 * a footer ends at the next bullet.
 */
const BREAKING_FOOTERS =
  /(?:^|\n)(?:\* BREAKING[ -]CHANGE:(?<bullet>(?:(?!\n\* )[\s\S])*)|BREAKING[ -]CHANGE:(?<plain>[\s\S]*))/gi;

/** Never throws: a message that does not match is a non-conventional commit. */
export function parse({ sha, message }: RawCommit): ParsedCommit {
  const header = message.replace(/\r?\n[\s\S]*$/, "");
  const body = message.slice(header.length);
  const groups = HEADER.exec(header)?.groups;
  const revert = revertOf(header, groups, body);

  const notes = breakingNotes(body);
  const breakingNote = notes.filter(Boolean).join("\n\n");
  const breaking = groups?.bang !== undefined || notes.length > 0;
  const pr = PULL_REQUEST.exec(withoutSkipMarker(header))?.[1];
  return {
    sha,
    header,
    conventional: groups !== undefined,
    ...(groups?.type !== undefined && { type: groups.type }),
    ...(groups?.scope !== undefined && { scope: groups.scope }),
    subject: groups?.subject ?? header,
    breaking,
    ...(breakingNote && { breakingNote }),
    ...(revert && { revert }),
    skip: hasSkipMarker(header) && !breaking,
    ...(pr !== undefined && { pr: Number(pr) }),
  };
}

/** A breaking change cannot be skipped, so its marker has no effect. */
export function ignoresSkipMarker(commit: ParsedCommit): boolean {
  return commit.breaking && hasSkipMarker(commit.header);
}

export function withoutSkipMarker(header: string): string {
  return header.replace(SKIP_MARKER, "");
}

export function withoutPullRequest(header: string): string {
  return header.replace(PULL_REQUEST, "");
}

function hasSkipMarker(header: string): boolean {
  return withoutSkipMarker(header) !== header;
}

function revertOf(
  header: string,
  groups: Record<string, string | undefined> | undefined,
  body: string,
): ParsedCommit["revert"] {
  const reverted = revertedHeader(withoutSkipMarker(header), groups);
  if (reverted === undefined) return undefined;
  const sha = REVERTED_SHA.exec(body)?.[1];
  const pr = REVERTED_PULL_REQUEST.exec(body)?.[1];
  return {
    ...(sha && { sha }),
    ...(pr && { pr: Number(pr) }),
    header: reverted,
  };
}

function revertedHeader(
  header: string,
  groups: Record<string, string | undefined> | undefined,
): string | undefined {
  if (groups?.type === "revert")
    return withoutSkipMarker(groups.subject as string);
  const reapplied = REAPPLY_HEADER.exec(header)?.groups?.quoted;
  if (reapplied) return `Revert ${reapplied}`;
  return REVERT_HEADER.exec(header)?.groups?.header;
}

/** The text of every breaking change footer, each up to the next blank line. */
function breakingNotes(body: string): string[] {
  return body
    .replaceAll("\r\n", "\n")
    .split(/\n[ \t]*\n/)
    .flatMap((paragraph) => [...paragraph.matchAll(BREAKING_FOOTERS)])
    .map(({ groups }) => (groups?.bullet ?? groups?.plain ?? "").trim());
}
