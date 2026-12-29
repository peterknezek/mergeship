import type { Git } from "../adapters/git.ts";
import {
  findLastRelease,
  type PassedOver,
  type PublishedVersion,
} from "../core/registry.ts";
import { type LastRelease, releaseTags } from "../core/version.ts";
import type { Log } from "./log.ts";
import type { PublishedPackage } from "./published.ts";

export interface FoundRelease {
  last: LastRelease | undefined;
  /** False if the last release is known only from the registry. */
  tagged: boolean;
  /** Higher versions on the registry that do not count, highest first. */
  passedOver: PassedOver[];
  /** The release tags in this history, highest first. */
  tags: LastRelease[];
  /** The stable versions on the registry. Empty if publishing is disabled. */
  versions: PublishedVersion[];
  /** The planned SHA and all its ancestors. Empty if nothing is published. */
  history: ReadonlySet<string>;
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
  const tags = releaseTags(await git.tagsMergedInto(sha), prefix);
  const [tagged] = tags;
  const versions = published ? await published.versions(log) : [];
  const history =
    versions.length > 0 ? await git.history(sha) : new Set<string>();
  const known = { tags, versions, history };
  if (!published)
    return { last: tagged, tagged: true, passedOver: [], ...known };

  const { last, passedOver } = await findLastRelease({
    tagged,
    published: versions,
    history,
    prefix,
    sourceOf: published.sourceOf,
  });
  const unknown = passedOver.filter(({ source }) => source === undefined);
  if (unknown.length > 0) log.warn(ofUnknownOrigin(unknown, prefix));
  return { last, tagged: last === tagged, passedOver, ...known };
}

function ofUnknownOrigin(unknown: PassedOver[], prefix: string): string {
  const versions = unknown.map(({ version }) => version.join("."));
  const tags = versions.map((version) => prefix + version);
  return [
    `Not counted, because mergeship cannot tell which commit it was built from: ${versions.join(", ")}.`,
    `If it was built from this history, tag its commit: ${tags.join(", ")}.`,
  ].join("\n  ");
}
