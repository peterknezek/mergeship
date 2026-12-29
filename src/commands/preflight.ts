import type { Git } from "../adapters/git.ts";
import type { PassedOver } from "../core/registry.ts";
import { compare, parseStable, type Version } from "../core/semver.ts";
import type { NextRelease } from "../core/version.ts";
import { ExitCode, MergeshipError } from "./errors.ts";

/** Refuses a tag that exists. One in this history would have been the last release. */
export async function checkTagIsFree(git: Git, tag: string): Promise<void> {
  if (!(await git.tagExists(tag))) return;
  throw new MergeshipError({
    exitCode: ExitCode.preflight,
    what: `The tag ${tag} already exists, but not as a release in this history.`,
    next: "Find out where the tag came from, then remove or fix it by hand.",
  });
}

/**
 * Refuses a version that is taken, or lower than one on the registry. `passedOver` holds every
 * version above the last release, highest first.
 */
export async function checkVersionIsNew(
  git: Git,
  { next, sha, prefix }: { next: NextRelease; sha: string; prefix: string },
  passedOver: PassedOver[],
): Promise<void> {
  const { version } = next;
  const [highest] = passedOver;
  if (!highest) return;
  const difference = compare(highest.version, parseStable(version) as Version);
  if (difference < 0) return;

  const refuse = (what: string, next: string) =>
    new MergeshipError({ exitCode: ExitCode.preflight, what, next });
  const { source } = highest;
  const taken = highest.version.join(".");
  if (source !== undefined && (await git.isAncestor(sha, source))) {
    throw refuse(
      `${version} was not published because ${taken} is already released and contains its commits.`,
      "No action is needed.",
    );
  }
  const addTag = `If ${taken} was built from this history, add the tag ${prefix}${taken} to its commit.`;
  if (difference > 0) {
    throw refuse(
      `${version} is lower than ${taken}, which is already on npm. Publishing it would move \`latest\` backwards.`,
      `Find out where ${taken} came from. ${addTag}`,
    );
  }
  throw source === undefined
    ? refuse(
        `${version} already exists on npm, and npm does not say which commit it was built from.`,
        addTag,
      )
    : refuse(
        `${version} already exists on npm and was not published from this history.`,
        `Check for a deleted tag. ${addTag}`,
      );
}
