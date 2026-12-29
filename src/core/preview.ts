import type { Bump } from "./bump.ts";
import { commandNotes } from "./command-notes.ts";
import { asMarkdown } from "./markdown.ts";
import type { Range } from "./range.ts";
import type { ParsedCommit } from "./schema.ts";
import type { NextRelease } from "./version.ts";

export const MERGE_METHODS = ["squash", "merge", "rebase"] as const;

/** How the pull request will be merged. It decides which commits reach the release branch. */
export type MergeMethod = (typeof MERGE_METHODS)[number];

/** Room for the notes. Cleaning them can add characters, up to the second limit. */
export const PREVIEW_NOTES_BYTES = 40_000;
/** GitHub allows 65,536 characters in a comment. */
const MAX_BYTES = 60_000;

/** Marks the comment with the preview. GitHub does not show it. */
const MARKER = "<!-- mergeship-preview -->";

const MAX_KINDS = 5;
const MAX_TYPE = 30;

/** The commit that a squash merge will make of the title. It has no SHA yet. */
export function squashCommit(title: string) {
  // More lines would become a body, which can have footers.
  const message = title.replace(/\s*[\r\n]+\s*/g, " ").trim();
  return { sha: "", authorName: "", message };
}

export interface Previewed {
  next: NextRelease | undefined;
  bump: Bump;
  previous: string | undefined;
  /** Why there is no release, in Markdown. */
  reason: string;
  /** The default notes. Empty without a release. */
  notes: string;
}

/**
 * The preview in Markdown. Its first line comes from mergeship alone or is escaped, and nothing in
 * it mentions anybody.
 */
export function previewText(previewed: Previewed): string {
  const { next, bump, previous, reason, notes } = previewed;
  const size = previous
    ? `(${bump}), up from ${previous}`
    : "(the first release)";
  const first = next
    ? `merging this PR will release **${next.version}** ${size}.`
    : `merging this PR will not create a release (${reason}).`;
  const line = `**Release preview:** ${first}\n`;
  return (
    cleaned(notes === "" ? line : `${line}\n${notes}`) ??
    `${line}\nThe notes are too long to show here.\n`
  );
}

/** The comment that shows a preview. */
export function previewComment(text: string): string {
  return `${MARKER}\n${text}`;
}

/**
 * The first comment with a preview that `login` wrote. Anyone can copy the marker, so the author
 * must be right too.
 */
export function ownPreview(
  comments: unknown[],
  login: string,
): { id: number; body: string } | undefined {
  for (const comment of comments) {
    const { id, body, user } = Object(comment);
    if (
      Number.isSafeInteger(id) &&
      typeof body === "string" &&
      body.startsWith(MARKER) &&
      Object(user).login === login
    )
      return { id, body };
  }
  return undefined;
}

function cleaned(text: string): string | undefined {
  const result = commandNotes(text, { authors: [], maxBytes: MAX_BYTES });
  return "notes" in result ? result.notes : undefined;
}

/** Why the pull request's own commits give no release. */
export function whyNothing(
  own: ParsedCommit[],
  { reverted, skipped, ignored }: Range,
  method: MergeMethod,
): string {
  if (own.length === 0) return "it has no commits of its own";
  const kindOf = (commit: ParsedCommit) => {
    if (reverted.includes(commit)) return "reverted before a release";
    if (skipped.includes(commit)) return "marked to be skipped";
    if (ignored.includes(commit)) return "not conventional";
    return `type "${(commit.type as string).slice(0, MAX_TYPE)}"`;
  };
  const kinds = [...new Set(own.map(kindOf))];
  const more = kinds.length > MAX_KINDS ? ["and more"] : [];
  const shown = [...kinds.slice(0, MAX_KINDS), ...more].join(", ");
  return method === "squash" && !shown.startsWith("type")
    ? `the title is ${shown}`
    : shown;
}

/** Why a pull request into another branch gives no release. */
export function whyElsewhere(target: string, release: string): string {
  return `it targets ${asMarkdown(target)}, not the release branch ${asMarkdown(release)}`;
}
