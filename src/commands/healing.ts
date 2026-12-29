import type { Git } from "../adapters/git.ts";
import { type GitHub, openGitHub } from "../adapters/github.ts";
import { RequestFailed } from "../adapters/http.ts";
import {
  findUnfinalized,
  type Healing,
  type LeftOut,
  MAX_LOOKS,
  type Unfinalized,
} from "../core/heal.ts";
import { defaultNotes } from "../core/notes.ts";
import { compareUrl } from "../core/plan.ts";
import type { HealEntry } from "../core/schema.ts";
import { printable } from "../core/text.ts";
import { addPullRequests, readChanges } from "./changes.ts";
import { MergeshipError } from "./errors.ts";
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
}

/**
 * The unfinalized releases with their notes, oldest first. A release must not wait for this, so
 * any failed request is a warning, and a later run looks again.
 */
export async function planHealing(
  git: Git,
  { found, settings, github, published, log }: HealingOptions,
): Promise<HealEntry[]> {
  const { repository } = github;
  // Only a dry run gets this far without it.
  if (repository === undefined || found.tags.length === 0) return [];
  if (github.token === undefined) {
    const skipped = "Releases to heal are not looked for without GITHUB_TOKEN.";
    if (found.lastHasTag) log.info(skipped);
    else log.warn(skipped);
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
    const reason = whatFailed(error);
    if (reason === undefined) throw error;
    log.warn(
      `Looking for releases to heal is left to a later run. ${printable(reason)}`,
    );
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

/** Looks up the GitHub release of a tag, and asks only once if the project has none at all. */
function lookUp(github: GitHub): (tag: string) => Promise<boolean> {
  let any: boolean | undefined;
  return async (tag) => {
    if (any === false) return false;
    if (await github.releaseOf(tag)) return true;
    // Also tells a missing GitHub release from a repository that the token cannot see.
    any ??= await github.hasReleases();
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
