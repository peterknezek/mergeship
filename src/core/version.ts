import type { Bump } from "./bump.ts";
import { compare, increment, parseStable, type Version } from "./semver.ts";

export interface Tag {
  name: string;
  /** The commit the tag points at. */
  sha: string;
}

export interface LastRelease {
  version: Version;
  tag: string;
  sha: string;
}

export interface NextRelease {
  version: string;
  tag: string;
}

const FIRST_VERSION: Version = [1, 0, 0];

/** Picks the highest release tag. `tags` must all be in the planned SHA's history. */
export function lastRelease(
  tags: Tag[],
  prefix: string,
): LastRelease | undefined {
  let highest: LastRelease | undefined;
  for (const { name, sha } of tags) {
    if (!name.startsWith(prefix)) continue;
    const version = parseStable(name.slice(prefix.length));
    if (version && (!highest || compare(version, highest.version) > 0)) {
      highest = { version, tag: name, sha };
    }
  }
  return highest;
}

/** What to release next, or undefined when there is nothing to release. */
export function nextRelease(
  last: Version | undefined,
  bump: Bump,
  prefix: string,
): NextRelease | undefined {
  if (bump === "none") return undefined;
  const version = (last ? increment(last, bump) : FIRST_VERSION).join(".");
  return { version, tag: `${prefix}${version}` };
}
