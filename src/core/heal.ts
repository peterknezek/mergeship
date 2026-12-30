import type { PublishedVersion } from "./registry.ts";
import { compare, type Version } from "./semver.ts";
import type { Release } from "./version.ts";

/**
 * How many release tags are looked up on GitHub, each with a request. A project with more tags
 * above its last GitHub release does not use GitHub releases.
 */
export const MAX_LOOKS = 100;

export interface HealSearch {
  /** The release tags in the planned SHA's history, highest first. */
  tags: Release[];
  /** Missing if publishing is disabled. */
  published: PublishedVersion[] | undefined;
  /** The planned SHA and all its ancestors. Needed only if something is published. */
  history: ReadonlySet<string>;
  prefix: string;
  /** Asked only as often as needed, like the other two. */
  sourceOf(published: PublishedVersion): Promise<string | undefined>;
  /** Whether a tag has a GitHub release that is not a draft. */
  hasGitHubRelease(tag: string): Promise<boolean>;
  /** Whether a tag exists, also outside this history. */
  isTaken(tag: string): Promise<boolean>;
}

export interface Unfinalized {
  release: Release;
  /** The release before it, where its commit range starts. */
  previous: Release;
  /** It has its tag, so only the GitHub release is missing. */
  hasTag: boolean;
}

export interface LeftOut {
  version: Version;
  why:
    | "unpublished"
    /** The registry does not say from which commit it was built. */
    | "unknown"
    /** Built from a commit outside this history. */
    | "elsewhere"
    /** Built from another commit than the one its tag is on. */
    | "not its tag"
    /** Built from this history, but its tag is on a commit outside of it. */
    | "tag elsewhere";
}

export interface Healing {
  /** The highest finalized release. Without one, nothing is healed. */
  finalized: Release | undefined;
  /** Oldest first. */
  heal: Unfinalized[];
  /** Higher than the finalized release, but not safe to finalize. Oldest first. */
  leftOut: LeftOut[];
}

/** Finds the releases above the highest finalized one that lack a tag or a GitHub release. */
export async function findUnfinalized(search: HealSearch): Promise<Healing> {
  const { tags, published, history, prefix } = search;
  const heal: Unfinalized[] = [];
  const leftOut: LeftOut[] = [];
  const finalized = await highestFinalized(search);
  if (!finalized) return { finalized, heal, leftOut };

  const tagOf = new Map(tags.map((tag) => [tag.version.join("."), tag]));
  const entryOf = new Map(
    published?.map((entry) => [entry.version.join("."), entry]),
  );
  const versions = [...tagOf, ...entryOf].map(([name, { version }]) => {
    return [name, version] as const;
  });
  const above = [...new Map(versions)]
    .filter(([, version]) => compare(version, finalized.version) > 0)
    .sort(([, a], [, b]) => compare(a, b));

  let previous = finalized;
  for (const [name, version] of above) {
    const onTag = tagOf.get(name);
    const entry = entryOf.get(name);
    const source = entry && (await search.sourceOf(entry));
    const built =
      source !== undefined && history.has(source)
        ? { version, tag: `${prefix}${name}`, sha: source }
        : undefined;
    const release = onTag ?? built;

    let why: LeftOut["why"] | undefined;
    if (published && !entry) why = "unpublished";
    else if (published && source === undefined) why = "unknown";
    else if (!release) why = "elsewhere";
    else if (published && source !== release.sha) why = "not its tag";
    else if (!onTag && (await search.isTaken(release.tag)))
      why = "tag elsewhere";

    if (why !== undefined) leftOut.push({ version, why });
    else if (release)
      heal.push({ release, previous, hasTag: onTag !== undefined });
    // The commits up to a release belong to it, even if it cannot be healed.
    if (release) previous = release;
  }
  return { finalized, heal, leftOut };
}

async function highestFinalized({
  tags,
  hasGitHubRelease,
}: HealSearch): Promise<Release | undefined> {
  for (const release of tags.slice(0, MAX_LOOKS))
    if (await hasGitHubRelease(release.tag)) return release;
  return undefined;
}

/**
 * The published versions that have no release tag, highest first. Asks nobody, so it leaves out
 * those whose commit takes a request to find. Versions below every tag are older than the tags.
 */
export function publishedWithoutTag({
  last,
  tags,
  versions,
  history,
}: {
  /** The last release, which can be known only from the registry. */
  last: Version | undefined;
  /** The release tags in this history, highest first. */
  tags: Release[];
  versions: PublishedVersion[];
  history: ReadonlySet<string>;
}): Version[] {
  const lowest = tags.at(-1);
  const same = (a: Version, b: Version) => compare(a, b) === 0;
  return versions
    .filter(
      ({ version, gitHead }) =>
        lowest !== undefined &&
        compare(version, lowest.version) > 0 &&
        !tags.some((tag) => same(tag.version, version)) &&
        ((gitHead !== undefined && history.has(gitHead)) ||
          (last !== undefined && same(last, version))),
    )
    .map(({ version }) => version);
}
