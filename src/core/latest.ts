import { compare, parseStable, type Version } from "./semver.ts";

/** What GitHub takes for `make_latest`. With `legacy` it decides by itself. */
export type MakeLatest = "true" | "false" | "legacy";

/** Whether a release is the latest one, given the tag of the one that GitHub shows as such. */
export function makeLatest(
  { tag, version }: { tag: string; version: string },
  latest: string | undefined,
): MakeLatest {
  if (latest === undefined) return "true";
  const prefix = tag.slice(0, -version.length);
  const shown = latest.startsWith(prefix)
    ? parseStable(latest.slice(prefix.length))
    : undefined;
  if (!shown) return "legacy";
  return compare(parseStable(version) as Version, shown) < 0 ? "false" : "true";
}
