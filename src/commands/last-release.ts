import type { Git } from "../adapters/git.ts";
import { findLastRelease, type PassedOver } from "../core/registry.ts";
import { type LastRelease, lastRelease } from "../core/version.ts";
import type { Log } from "./log.ts";
import type { PublishedPackage } from "./published.ts";

export interface FoundRelease {
  last: LastRelease | undefined;
  /** False if the last release is known only from the registry. */
  tagged: boolean;
  /** Higher versions on the registry that do not count, highest first. */
  passedOver: PassedOver[];
}

/** Finds the last release in the history of `sha`, from the tags and the registry. */
export async function findRelease(
  git: Git,
  {
    sha,
    prefix,
    published,
    log,
  }: {
    sha: string;
    prefix: string;
    /** Missing if publishing is disabled. */
    published: PublishedPackage | undefined;
    log: Log;
  },
): Promise<FoundRelease> {
  const tagged = lastRelease(await git.tagsMergedInto(sha), prefix);
  if (!published) return { last: tagged, tagged: true, passedOver: [] };

  const versions = await published.versions();
  const { last, passedOver } = await findLastRelease({
    tagged,
    published: versions,
    history: versions.length > 0 ? await git.history(sha) : new Set(),
    prefix,
    sourceOf: published.sourceOf,
  });
  const unknown = passedOver.filter(({ source }) => source === undefined);
  if (unknown.length > 0) log.warn(ofUnknownOrigin(unknown, prefix));
  return { last, tagged: last === tagged, passedOver };
}

function ofUnknownOrigin(unknown: PassedOver[], prefix: string): string {
  const versions = unknown.map(({ version }) => version.join("."));
  const tags = versions.map((version) => prefix + version);
  return [
    `Not counted, because mergeship cannot tell which commit it was built from: ${versions.join(", ")}.`,
    `If it was built from this history, tag its commit: ${tags.join(", ")}.`,
  ].join("\n  ");
}
