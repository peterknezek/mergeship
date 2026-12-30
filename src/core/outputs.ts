import { asMarkdown } from "./markdown.ts";
import type { ParsedCommit, Plan } from "./schema.ts";

const MAX_LISTED = 100;

/**
 * The lines for `GITHUB_OUTPUT`. A value ends only at the delimiter, so with one that nobody can
 * guess, no value can add an output of its own.
 */
export function outputLines(
  values: Record<string, string | undefined>,
  delimiter: string,
): string {
  return Object.entries(values)
    .map(
      ([name, value = ""]) => `${name}<<${delimiter}\n${value}\n${delimiter}\n`,
    )
    .join("");
}

/** The job summary in Markdown. */
export function summary(
  plan: Pick<
    Plan,
    "released" | "reason" | "version" | "previous" | "bump" | "sha"
  >,
  {
    notes,
    ignored,
  }: {
    /** The final notes, in Markdown. */
    notes: string;
    /** The commits that are not conventional. */
    ignored: ParsedCommit[];
  },
): string {
  const { released, reason = "", version, previous, bump, sha } = plan;
  const size = previous
    ? `A ${bump} release, up from ${previous}`
    : "The first release";
  const blocks = released
    ? [
        `# Release ${version}`,
        `${size}, of commit ${short(sha)}.`,
        notes.trimEnd(),
      ]
    : ["# No release", asMarkdown(reason)];
  if (ignored.length > 0)
    blocks.push("## Not conventional and ignored", list(ignored));
  return blocks.map((block) => `${block}\n\n`).join("");
}

/** The job summary of publish, in Markdown. */
export function publishSummary(
  name: string,
  { version, sha, already }: { version: string; sha: string; already: boolean },
): string {
  const was = already ? "Already published" : "Published";
  return `# ${was}: ${asMarkdown(name)} ${version}\n\nBuilt from commit ${short(sha)}.\n\n`;
}

/** The job summary of finalize, in Markdown. */
export function finalizeSummary(tag: string, url: string): string {
  return `# Released ${asMarkdown(tag)}\n\n[GitHub release](<${url}>)\n\n`;
}

/** What finalize adds to the job summary for each healed release. */
export function healSummary(tag: string, url: string): string {
  return `# Healed ${asMarkdown(tag)}\n\n[GitHub release](<${url}>)\n\n`;
}

function list(commits: ParsedCommit[]): string {
  const more = commits.length - MAX_LISTED;
  return [
    ...commits
      .slice(0, MAX_LISTED)
      .map(({ sha, header }) => `- ${short(sha)} ${asMarkdown(header)}`),
    ...(more > 0 ? [`- and ${more} more`] : []),
  ].join("\n");
}

function short(sha: string): string {
  return sha.slice(0, 7);
}
