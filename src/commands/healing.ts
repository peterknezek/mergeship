import type { Git } from "../adapters/git.ts";
import { type GitHub, openGitHub } from "../adapters/github.ts";
import { RequestFailed } from "../adapters/http.ts";
import {
  findUnfinalized,
  type Healing,
  type LeftOut,
  MAX_LOOKS,
  publishedWithoutTag,
  type Unfinalized,
} from "../core/heal.ts";
import { defaultNotes } from "../core/notes.ts";
import { compareUrl } from "../core/plan.ts";
import type { HealEntry } from "../core/schema.ts";
import { printable } from "../core/text.ts";
import type { NextRelease } from "../core/version.ts";
import { addPullRequests, readChanges } from "./changes.ts";
import { ExitCode, MergeshipError } from "./errors.ts";
import type { FoundRelease } from "./last-release.ts";
import type { Log } from "./log.ts";
import type { Platform } from "./platform.ts";
import type { PublishedPackage } from "./published.ts";
import type { Settings } from "./settings.ts";

export interface HealingOptions {
  found: FoundRelease;
  settings: Settings;
  github: Platform["github"];
  /** Missing if publishing is disabled. */
  published: PublishedPackage | undefined;
  log: Log;
  /** What this run releases. Missing if there is nothing new. */
  next: NextRelease | undefined;
  dryRun: boolean;
}

/**
 * The unfinalized releases with their notes, oldest first. A failed request stops a new release,
 * because no run after it would heal the older ones. Otherwise it is only a warning.
 */
export async function planHealing(
  git: Git,
  { found, settings, github, published, log, next, dryRun }: HealingOptions,
): Promise<HealEntry[]> {
  const { repository } = github;
  // Only a dry run gets this far without it.
  if (repository === undefined || found.tags.length === 0) return [];
  if (github.token === undefined) {
    const lost = next !== undefined && untagged(found).length > 0;
    const text = notLookedFor(
      "Releases to heal are not looked for without GITHUB_TOKEN.",
      found,
      next,
    );
    if (found.lastHasTag && !lost) log.info(text);
    else log.warn(text);
    return [];
  }

  let healing: Healing;
  try {
    healing = await findUnfinalized({
      ...found,
      published: published && found.versions,
      prefix: settings.tag_prefix,
      sourceOf: async (version) => published?.sourceOf(version),
      hasGitHubRelease: lookUp(
        openGitHub({ url: github.apiUrl, token: github.token, repository }),
      ),
      isTaken: git.tagExists,
    });
  } catch (error) {
    const what = whatFailed(error);
    if (what === undefined) throw error;
    const why = `Releases to heal cannot be looked for. ${printable(what)}`;
    if (next && !dryRun) {
      throw new MergeshipError({
        exitCode: ExitCode.remote,
        what: [why, ...lostWith(next, found)].join("\n"),
        next: "Run plan again later. If it keeps failing, check that the GitHub token can read the contents of the repository.",
      });
    }
    log.warn(notLookedFor(why, found, next));
    return [];
  }

  if (!healing.finalized) {
    const looked = Math.min(found.tags.length, MAX_LOOKS);
    log.info(
      `heal          none of the ${looked} highest release tags has a GitHub release, so nothing is healed`,
    );
  }
  warnAbout(healing.leftOut, found, settings.tag_prefix, log);

  const entries: HealEntry[] = [];
  for (const unfinalized of healing.heal) {
    const { release, hasTag } = unfinalized;
    log.info(
      `heal          ${printable(release.tag)} (${hasTag ? "no GitHub release" : "no tag"})`,
    );
    const notes = await notesOf(git, unfinalized, {
      github: { ...github, repository },
      settings,
      log,
    });
    const { version, tag, sha } = release;
    entries.push({ version: version.join("."), tag, sha, notes });
  }
  return entries;
}

const untagged = ({ last, ...known }: FoundRelease) =>
  publishedWithoutTag({ last: last?.version, ...known });

/** Healing starts at the highest finalized release, so a new one ends it for all before it. */
const lostWith = ({ version }: NextRelease, found: FoundRelease): string[] => [
  `Once ${version} is finalized, no later run heals an older release.`,
  ...withoutTag(found),
];

function withoutTag(found: FoundRelease): string[] {
  const versions = untagged(found).map((version) => version.join("."));
  return versions.length > 0
    ? [`Published without a tag: ${versions.join(", ")}.`]
    : [];
}

function notLookedFor(
  why: string,
  found: FoundRelease,
  next: NextRelease | undefined,
): string {
  const lines = next
    ? [
        ...lostWith(next, found),
        "To heal older releases, solve this and run plan again before this release goes on.",
      ]
    : ["This is left to a later run.", ...withoutTag(found)];
  return [why, ...lines].join("\n  ");
}

/** Looks up the GitHub release of a tag, and asks only once if the project has none at all. */
function lookUp(github: GitHub): (tag: string) => Promise<boolean> {
  let any: boolean | undefined;
  return async (tag) => {
    if (any === false) return false;
    if (await github.gitHubReleaseOf(tag)) return true;
    // Also tells a missing GitHub release from a repository that the token cannot see.
    any ??= await github.hasGitHubReleases();
    return false;
  };
}

async function notesOf(
  git: Git,
  { release, previous }: Unfinalized,
  {
    github,
    settings,
    log,
  }: {
    github: Platform["github"] & { repository: string };
    settings: Settings;
    log: Log;
  },
): Promise<string> {
  const span = { from: previous.sha, to: release.sha };
  const changes = await readChanges(git, span);
  await addPullRequests(changes, github, log);
  const { serverUrl, repository } = github;
  const [from, to] = [previous.tag, release.tag];
  return defaultNotes(changes.range.counted, {
    headings: settings,
    compareUrl: compareUrl({ serverUrl, repository, from, to }),
  });
}

function whatFailed(error: unknown): string | undefined {
  if (error instanceof MergeshipError) return error.problem.what;
  return error instanceof RequestFailed ? error.message : undefined;
}

function warnAbout(
  leftOut: LeftOut[],
  { passedOver }: FoundRelease,
  prefix: string,
  log: Log,
): void {
  // Finding the last release has already warned about these.
  const reported = new Set(
    passedOver
      .filter(({ source }) => source === undefined)
      .map(({ version }) => version.join(".")),
  );
  const lines = leftOut
    .map(({ version, why }) => ({ version: version.join("."), why }))
    .filter(({ version }) => !reported.has(version))
    .map(({ version, why }) => {
      const tag = printable(prefix + version);
      return {
        unpublished: `${version} has the tag ${tag}, but is not on the registry.`,
        unknown: `The registry does not say which commit ${version} was built from.`,
        elsewhere: `${version} was not built from this history.`,
        "not its tag": `${version} was built from another commit than the one with the tag ${tag}.`,
        "tag elsewhere": `${version} was built from this history, but the tag ${tag} is on a commit outside of it.`,
      }[why];
    });
  if (lines.length === 0) return;
  log.warn(
    [
      "Not healed, because it is not certain what to tag:",
      ...lines,
      "Check them, and create a missing tag or GitHub release by hand.",
    ].join("\n  "),
  );
}
