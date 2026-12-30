import type { Bump } from "./bump.ts";
import { compare, increment, parseStable, type Version } from "./semver.ts";

export interface Tag {
  name: string;
  /** The commit the tag points at. */
  sha: string;
}

/** A release that exists, with the commit it was built from. */
export interface Release {
  version: Version;
  tag: string;
  sha: string;
}

export interface NextRelease {
  version: string;
  tag: string;
}

const FIRST_VERSION: Version = [1, 0, 0];

/** Picks the release tags, highest first. */
export function releaseTags(tags: Tag[], prefix: string): Release[] {
  return tags
    .flatMap(({ name, sha }) => {
      const version = name.startsWith(prefix)
        ? parseStable(name.slice(prefix.length))
        : undefined;
      return version ? [{ version, tag: name, sha }] : [];
    })
    .sort((a, b) => compare(b.version, a.version));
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
