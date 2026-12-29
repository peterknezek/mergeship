import { type Git, openGit } from "../adapters/git.ts";
import { type Bump, bumpFor } from "../core/bump.ts";
import { ignoresSkipMarker, parse } from "../core/commit.ts";
import { classify, type Range } from "../core/range.ts";
import { findLastRelease, type PassedOver } from "../core/registry.ts";
import type { ParsedCommit } from "../core/schema.ts";
import { printable } from "../core/text.ts";
import { type LastRelease, lastRelease, nextRelease } from "../core/version.ts";
import { ExitCode, MergeshipError } from "./errors.ts";
import type { Log } from "./log.ts";
import type { Platform } from "./platform.ts";
import {
  checkBranch,
  checkConcurrency,
  checkTagIsFree,
  checkVersionIsNew,
} from "./preflight.ts";
import { openPackage, type PublishedPackage } from "./published.ts";
import type { Settings } from "./settings.ts";

export interface PlanOptions {
  /** The repository root. */
  cwd: string;
  settings: Settings;
  platform: Platform;
  /** Skips the checks that matter only for a real release. */
  dryRun: boolean;
  log: Log;
}

/** The fields have the names and meaning they have in `plan.json`. */
export interface PlanResult {
  /** The plan contains a release. It is not published yet. */
  released: boolean;
  /** Set when there is no release. */
  reason?: string;
  version?: string;
  /** Missing before the first release. */
  previous?: string;
  bump: Bump;
  tag?: string;
  sha: string;
}

/** Decides the next version without changing anything. */
export async function plan({
  cwd,
  settings,
  platform,
  dryRun,
  log,
}: PlanOptions): Promise<PlanResult> {
  const prefix = settings.tag_prefix;
  const git = openGit(cwd);
  const sha = await plannedSha(git, cwd);
  const tagged = lastRelease(await git.tagsMergedInto(sha), prefix);
  const published =
    settings["publish.registry"] === "none"
      ? undefined
      : openPackage(cwd, platform);
  const { last, passedOver } = published
    ? await searchRegistry(git, { sha, prefix, tagged, published })
    : { last: tagged, passedOver: [] };
  const commits = (await git.commits({ from: last?.sha, to: sha })).map(parse);
  const range = classify(commits);
  const bump = bumpFor(range.counted);
  const next = nextRelease(last?.version, bump, prefix);

  const lines = commits.map(describe);
  log.info(
    `last release  ${last ? `${last.tag} (${count(commits.length)} ago${last === tagged ? "" : ", not tagged"})` : "none"}`,
  );
  log.info(`commits       ${lines.join(`\n${" ".repeat(14)}`) || "none"}`);
  log.info(`bump          ${bump}`);
  log.info(`next version  ${next?.version ?? "none"}`);

  warnAbout(range.ignored, "not conventional and ignored", log);
  warnAbout(
    range.counted.filter(ignoresSkipMarker),
    "breaking, so the skip marker is ignored",
    log,
  );

  const unknown = passedOver.filter(({ source }) => source === undefined);
  if (unknown.length > 0) log.warn(ofUnknownOrigin(unknown, prefix));

  const decided = {
    ...(last && { previous: last.version.join(".") }),
    bump,
    sha,
  };
  if (!next) {
    const reason = whyNoRelease(commits, range, last);
    log.info(reason);
    return { released: false, reason, ...decided };
  }

  await checkTagIsFree(git, next.tag);
  await checkVersionIsNew(git, { next, sha, prefix }, passedOver);
  await published?.checkToken();
  if (!dryRun) {
    await checkBranch(git, settings.branch, platform);
    checkConcurrency(cwd, platform, log);
  }
  return { released: true, ...next, ...decided };
}

async function searchRegistry(
  git: Git,
  {
    sha,
    prefix,
    tagged,
    published,
  }: {
    sha: string;
    prefix: string;
    tagged: LastRelease | undefined;
    published: PublishedPackage;
  },
) {
  const versions = await published.versions();
  return findLastRelease({
    tagged,
    published: versions,
    history: versions.length > 0 ? await git.history(sha) : new Set(),
    prefix,
    sourceOf: published.sourceOf,
  });
}

function ofUnknownOrigin(unknown: PassedOver[], prefix: string): string {
  const versions = unknown.map(({ version }) => version.join("."));
  const tags = versions.map((version) => prefix + version);
  return [
    `Not counted, because mergeship cannot tell which commit it was built from: ${versions.join(", ")}.`,
    `If it was built from this history, tag its commit: ${tags.join(", ")}.`,
  ].join("\n  ");
}

async function plannedSha(git: Git, cwd: string): Promise<string> {
  const checkout = await git.checkout();
  switch (checkout.state) {
    case "ready":
      return checkout.headSha;
    case "shallow":
      throw new MergeshipError({
        exitCode: ExitCode.usage,
        what: "The git history is incomplete, because this is a shallow clone.",
        next: "Add `fetch-depth: 0` to `actions/checkout`, or run `git fetch --unshallow`.",
      });
    case "empty":
      throw new MergeshipError({
        exitCode: ExitCode.usage,
        what: `The repository in ${cwd} has no commits yet.`,
        next: "Commit something first.",
      });
    case "unreadable":
      throw new MergeshipError({
        exitCode: ExitCode.usage,
        what: `Git cannot read a repository in ${cwd}: ${checkout.reason}`,
        next: "Check that git is installed, and name the repository's folder with --cwd.",
      });
  }
}

function count(commits: number): string {
  return commits === 1 ? "1 commit" : `${commits} commits`;
}

/** Starts with the SHA, because a line must not start with text from a commit. */
function describe(commit: ParsedCommit): string {
  return `${commit.sha.slice(0, 7)} ${printable(commit.header)}`;
}

function warnAbout(commits: ParsedCommit[], are: string, log: Log): void {
  if (commits.length === 0) return;
  const verb = commits.length === 1 ? "is" : "are";
  log.warn(
    [`${count(commits.length)} ${verb} ${are}:`, ...commits.map(describe)].join(
      "\n  ",
    ),
  );
}

function whyNoRelease(
  commits: ParsedCommit[],
  { reverted, skipped }: Range,
  last: LastRelease | undefined,
): string {
  const since = last ? ` since ${last.tag}` : "";
  if (commits.length === 0) return `No release: there are no commits${since}.`;
  const leftOut = new Map([
    ...reverted.map((commit) => [commit, "reverted"] as const),
    ...skipped.map((commit) => [commit, "skipped"] as const),
  ]);
  const types = new Set(
    commits.map(
      (commit) => leftOut.get(commit) ?? commit.type ?? "not conventional",
    ),
  );
  const verb = commits.length === 1 ? "is" : "are";
  return `No release: the ${count(commits.length)}${since} ${verb} ${[...types].join(", ")}. This is not an error.`;
}
