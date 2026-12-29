import { asListItem, asMarkdownLines } from "./markdown.ts";
import type { Change, ParsedCommit } from "./schema.ts";
import type { Settings } from "./settings.ts";

/** GitHub refuses release notes that are much longer. */
export const MAX_BYTES = 100_000;

/** A commit, with the login of its author if that is known. */
type CreditedCommit = ParsedCommit & Pick<Change, "login">;

export interface NotesOptions {
  /** The settings with the heading of each group. */
  headings: Pick<Settings, `notes.groups.${keyof typeof GROUPS}`>;
  /** Missing for the first release. */
  compareUrl: string | undefined;
  /** The longest notes, if they must be shorter than MAX_BYTES. */
  maxBytes?: number;
}

/** In the order of the notes. */
const GROUPS = {
  breaking: ({ breaking }: ParsedCommit) => breaking,
  feat: ({ type }: ParsedCommit) => type === "feat",
  fix: ({ type }: ParsedCommit) => type === "fix",
  perf: ({ type }: ParsedCommit) => type === "perf",
  revert: ({ revert }: ParsedCommit) => revert !== undefined,
};

/**
 * Writes the default notes in Markdown. `commits` are the counted ones of `classify`, oldest
 * first.
 */
export function defaultNotes(
  commits: CreditedCommit[],
  { headings, compareUrl, maxBytes = MAX_BYTES }: NotesOptions,
): string {
  const byScope = commits.toSorted((a, b) => order(a.scope, b.scope));
  const names = Object.keys(GROUPS) as (keyof typeof GROUPS)[];
  const footer = compareUrl ? [`**Full Changelog**: ${compareUrl}`] : [];

  const blocks: string[] = [];
  // Room for the footer and for the line about what is left out.
  let room = maxBytes - bytes(footer.join("")) - 100;
  let leftOut = 0;
  for (const name of names) {
    const heading = `## ${headings[`notes.groups.${name}`]}`;
    const entries: string[] = [];
    for (const commit of byScope.filter(GROUPS[name])) {
      const entry = describe(commit, name === "breaking");
      const size =
        bytes(entry) + 1 + (entries.length === 0 ? bytes(heading) + 4 : 0);
      if (size > room) {
        leftOut++;
        continue;
      }
      room -= size;
      entries.push(entry);
    }
    if (entries.length > 0) blocks.push(heading, entries.join("\n"));
  }
  if (leftOut > 0) blocks.push(`${leftOut} more entries do not fit here.`);
  return `${[...blocks, ...footer].join("\n\n")}\n`;
}

function describe(
  { sha, scope, subject, breakingNote, login }: CreditedCommit,
  withNote: boolean,
): string {
  const line = [
    "-",
    scope && `**${asListItem(scope)}:**`,
    // Can be empty. A second space after the dash would move the start of the item.
    asListItem(subject),
    // Missing for a commit that a merge has yet to make.
    sha && `(${sha.slice(0, 7)})`,
    login && `by @${login}`,
  ]
    .filter(Boolean)
    .join(" ");
  const note = withNote && breakingNote ? asMarkdownLines(breakingNote) : [];
  // The indentation keeps the note inside the list item.
  return [line, ...note.map((text) => text && `  ${text}`)].join("\n");
}

/** By code unit, so that the order is the same on every machine. No scope comes first. */
function order(a = "", b = ""): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** The length in UTF-8. */
export function bytes(text: string): number {
  return encodeURIComponent(text.toWellFormed()).replace(/%../g, "%").length;
}
