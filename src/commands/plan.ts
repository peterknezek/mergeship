import { openGit } from "../adapters/git.ts";
import { type Bump, bumpFor } from "../core/bump.ts";
import { ignoresSkipMarker, parse } from "../core/commit.ts";
import { classify, type Range } from "../core/range.ts";
import type { ParsedCommit } from "../core/schema.ts";
import { printable } from "../core/text.ts";
import { type LastRelease, lastRelease, nextRelease } from "../core/version.ts";
import { ExitCode, MergeshipError } from "./errors.ts";
import type { Log } from "./log.ts";

export interface PlanOptions {
  cwd: string;
  tagPrefix: string;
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
  tagPrefix,
  log,
}: PlanOptions): Promise<PlanResult> {
  const git = openGit(cwd);
  const sha = await plannedSha(git, cwd);
  const last = lastRelease(await git.tagsMergedInto(sha), tagPrefix);
  const commits = (await git.commits({ from: last?.sha, to: sha })).map(parse);
  const range = classify(commits);
  const bump = bumpFor(range.counted);
  const next = nextRelease(last?.version, bump, tagPrefix);

  const lines = commits.map(describe);
  log.info(
    `last release  ${last ? `${last.tag} (${count(commits.length)} ago)` : "none"}`,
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

  // A tag in this history would have been the last release, so this one is not.
  if (await git.tagExists(next.tag)) {
    throw new MergeshipError({
      exitCode: ExitCode.preflight,
      what: `The tag ${next.tag} already exists, but not as a release in this history.`,
      next: "Find out where the tag came from, then remove or fix it by hand.",
    });
  }
  return { released: true, ...next, ...decided };
}

async function plannedSha(
  git: ReturnType<typeof openGit>,
  cwd: string,
): Promise<string> {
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
