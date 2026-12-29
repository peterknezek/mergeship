import type { PassedOver, PublishedVersion } from "./registry.ts";
import { compare, parseStable, type Version } from "./semver.ts";
import type { Release } from "./version.ts";

/** Whether a version can be released: it must be new, and higher than what is out already. */

/** Why a planned version cannot be released. */
export type Obstacle =
  /** The tag exists, but neither in this history nor on a later commit. */
  | { why: "tag taken" }
  | {
      why: /** This or a higher version was released from a later commit. */
        | "out of date"
        /** A higher version is on the registry. */
        | "lower"
        /** It is on the registry, built from a commit outside this history. */
        | "version taken"
        /** It is on the registry, which does not say from which commit it was built. */
        | "origin unknown";
      /** The version that is in the way. */
      version: Version;
    };

export interface PlannedVersion {
  /** Stable, and higher than the last release. */
  version: string;
  /** Whether its tag exists. In this history it would have been the last release. */
  tagTaken: boolean;
  /** The release tags on commits that contain the planned SHA, highest first. */
  later: Release[];
  /** Every version on the registry above the last release, highest first. */
  passedOver: PassedOver[];
  /** Whether a commit contains the planned SHA. */
  isLater(sha: string): Promise<boolean>;
}

/** What stands in the way of releasing the planned version, or undefined if nothing does. */
export async function findObstacle({
  version: planned,
  tagTaken,
  later: [tagged],
  passedOver: [published],
  isLater,
}: PlannedVersion): Promise<Obstacle | undefined> {
  const version = parseStable(planned) as Version;
  if (tagged && compare(tagged.version, version) >= 0)
    return { why: "out of date", version: tagged.version };

  const difference = published ? compare(published.version, version) : -1;
  if (published && difference >= 0) {
    const { source } = published;
    if (source !== undefined && (await isLater(source)))
      return { why: "out of date", version: published.version };
  }
  if (tagTaken) return { why: "tag taken" };
  if (!published || difference < 0) return undefined;
  if (difference > 0) return { why: "lower", version: published.version };
  return {
    why: published.source === undefined ? "origin unknown" : "version taken",
    version: published.version,
  };
}

/** What the registry says about a version. */
export interface Look {
  found: boolean;
  /** The commit it was built from, if the registry says. */
  source?: string | undefined;
}

/** Whether a version can be published from a commit, or already was. */
export type Standing = "free" | "done" | "taken" | "origin unknown";

export function standingOf({ found, source }: Look, sha: string): Standing {
  if (!found) return "free";
  if (source === undefined) return "origin unknown";
  return source === sha ? "done" : "taken";
}

/** The highest version on the registry, if it is above this one. Highest first. */
export function higherRelease(
  version: string,
  [highest]: PublishedVersion[],
): Version | undefined {
  return highest &&
    compare(highest.version, parseStable(version) as Version) > 0
    ? highest.version
    : undefined;
}
