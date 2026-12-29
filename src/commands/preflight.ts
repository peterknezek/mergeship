import { join } from "node:path";
import { readDataFile } from "../adapters/data-file.ts";
import type { Git } from "../adapters/git.ts";
import { openGitHub } from "../adapters/github.ts";
import { RequestFailed } from "../adapters/http.ts";
import type { PassedOver } from "../core/registry.ts";
import { compare, parseStable, type Version } from "../core/semver.ts";
import { printable } from "../core/text.ts";
import type { NextRelease } from "../core/version.ts";
import { ExitCode, MergeshipError, remoteFailure } from "./errors.ts";
import type { Log } from "./log.ts";
import type { Platform } from "./platform.ts";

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

/** Refuses to release from anything but the release branch, and returns its name. */
export async function checkBranch(
  git: Git,
  configured: string | undefined,
  { github }: Platform,
): Promise<string> {
  const release = configured ?? (await defaultBranch(git, github));
  const refuse = (what: string) =>
    new MergeshipError({
      exitCode: ExitCode.preflight,
      what,
      next: `Run on ${printable(release)}, name another release branch with --branch, or use --dry-run to only look.`,
    });

  const { ref } = github;
  const current =
    ref === undefined
      ? await git.currentBranch()
      : ref.replace("refs/heads/", "");
  if (current === undefined)
    throw refuse(
      `No branch is checked out, so this is not the release branch ${printable(release)}.`,
    );
  if (current !== release)
    throw refuse(
      `The branch ${printable(current)} is not the release branch ${printable(release)}.`,
    );
  return release;
}

/** The default branch as the event names it that started the job, so nobody has to ask GitHub. */
export function defaultBranchOfEvent({
  eventFile,
  repository,
}: Platform["github"]): string | undefined {
  if (eventFile === undefined) return undefined;
  const file = readDataFile(eventFile, JSON.parse);
  const event = Object(file.state === "ready" ? file.content : {});
  const { full_name: name, default_branch: branch } = Object(event.repository);
  if (String(name).toLowerCase() !== repository?.toLowerCase())
    return undefined;
  return typeof branch === "string" && branch !== "" ? branch : undefined;
}

async function defaultBranch(
  git: Git,
  github: Platform["github"],
): Promise<string> {
  const named = defaultBranchOfEvent(github);
  if (named !== undefined) return named;
  const { apiUrl, token, repository } = github;
  if (repository !== undefined) {
    try {
      const api = openGitHub({ url: apiUrl, token, repository });
      return await api.defaultBranch();
    } catch (error) {
      throw error instanceof RequestFailed ? remoteFailure(error) : error;
    }
  }
  const branch = await git.originBranch();
  if (branch !== undefined) return branch;
  throw new MergeshipError({
    exitCode: ExitCode.usage,
    what: "The release branch is not known.",
    next: "Name it with --branch or in mergeship.toml, or use --dry-run to plan on any branch.",
  });
}

/** Refuses to plan a release for a repository that later steps could not find. */
export function checkRepository(repository: string | undefined): string {
  if (repository !== undefined) return repository;
  throw new MergeshipError({
    exitCode: ExitCode.usage,
    what: "The repository on GitHub is not known, because the remote `origin` does not point there.",
    next: "Set GITHUB_REPOSITORY to owner/repo, or use --dry-run to only look.",
  });
}

/** Warns if two release runs could overlap. Knows only the workflow file, so it never refuses. */
export function checkConcurrency(
  root: string,
  { github: { workflow } }: Platform,
  log: Log,
): void {
  if (workflow === undefined) return;
  const file = readDataFile(join(root, workflow), Bun.YAML.parse);
  const { concurrency } = Object(file.state === "ready" ? file.content : {});
  if (concurrency && concurrency["cancel-in-progress"] !== true) return;
  log.warn(
    [
      `${printable(workflow)} has no \`concurrency\` group that lets a running release finish.`,
      "Without it, two merges can plan the same version. Add this at the top level:",
      "concurrency: { group: release, cancel-in-progress: false }",
    ].join("\n  "),
  );
}
