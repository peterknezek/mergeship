import { type Git, openGit } from "../adapters/git.ts";
import { bumpFor } from "../core/bump.ts";
import { defaultNotes } from "../core/notes.ts";
import { summary } from "../core/outputs.ts";
import { compareUrl, planCommit, repositoryOf } from "../core/plan.ts";
import { type Plan, type PlanCommit, SCHEMA_VERSION } from "../core/schema.ts";
import { printable } from "../core/text.ts";
import { nextRelease } from "../core/version.ts";
import { addSummary, setOutputs } from "./actions.ts";
import { addPullRequests, type Changes, readChanges } from "./changes.ts";
import { logDecision, whyNoRelease } from "./decision-log.ts";
import { ExitCode, MergeshipError } from "./errors.ts";
import { planHealing } from "./healing.ts";
import { findRelease } from "./last-release.ts";
import type { Log } from "./log.ts";
import { notesFromCommand } from "./notes-command.ts";
import { openPlanDir } from "./plan-dir.ts";
import type { Platform } from "./platform.ts";
import {
  checkBranch,
  checkConcurrency,
  checkRepository,
  checkTagIsFree,
  checkVersionIsNew,
} from "./preflight.ts";
import { openPackage } from "./published.ts";
import type { Settings } from "./settings.ts";

export interface PlanOptions {
  /** The repository root. */
  cwd: string;
  settings: Settings;
  /** Where the plan files go. */
  planDir: string;
  platform: Platform;
  /** Writes no plan files, and skips the checks that matter only for a real release. */
  dryRun: boolean;
  log: Log;
}

/** The part of the plan that says what is released. */
export type Decision = Pick<
  Plan,
  "released" | "reason" | "version" | "previous" | "bump" | "tag" | "sha"
>;

/** Decides the next version, and changes nothing outside the plan folder. */
export async function plan({
  cwd,
  settings,
  planDir,
  platform,
  dryRun,
  log,
}: PlanOptions): Promise<Decision> {
  const prefix = settings.tag_prefix;
  const git = openGit(cwd);
  const github = await withRepository(platform.github, git);

  const sha = await plannedSha(git, cwd);
  const published =
    settings["publish.registry"] === "none"
      ? undefined
      : openPackage(cwd, platform);
  const found = await findRelease(git, { sha, prefix, published, log });
  const { last, passedOver } = found;
  const changes = await readChanges(git, { from: last?.sha, to: sha });
  const bump = bumpFor(changes.range.counted);
  const next = nextRelease(last?.version, bump, prefix);
  logDecision(found, changes, { bump, next }, log);
  const reason = next ? undefined : whyNoRelease(changes, last);
  if (reason !== undefined) log.info(reason);

  if (next) {
    await checkTagIsFree(git, next.tag);
    await checkVersionIsNew(git, { next, sha, prefix }, passedOver);
    await published?.checkToken();
  }
  const target = dryRun
    ? undefined
    : {
        branch: await checkBranch(git, settings.branch, platform),
        repository: checkRepository(github.repository),
      };
  if (next && !dryRun) checkConcurrency(cwd, platform, log);

  const linkTo = (to: string) =>
    last && compareLink(github, { from: last.tag, to });
  let notes = "";
  if (next) {
    await addPullRequests(changes, github, log);
    notes = defaultNotes(changes.range.counted, {
      headings: settings,
      compareUrl: linkTo(next.tag),
    });
  }

  const decision: Decision = {
    released: next !== undefined,
    ...(reason !== undefined && { reason }),
    ...next,
    ...(last && { previous: last.version.join(".") }),
    bump,
    sha,
  };
  const heal = await planHealing(git, {
    found,
    settings,
    github,
    published,
    log,
  });
  const files = target && openPlanDir(planDir);
  if (files) {
    const link = linkTo(sha);
    const content: Plan = {
      schema_version: SCHEMA_VERSION,
      ...decision,
      ...target,
      package: published?.name ?? null,
      ...(link !== undefined && { compare_url: link }),
      created_at: new Date().toISOString(),
      heal,
      commits: await planCommits(git, changes),
      default_notes: notes,
    };
    if (next)
      notes = await notesFromCommand(content, { cwd, settings, platform, log });
    files.write(content, notes);
    log.info(`plan          ${printable(files.planFile)}`);
  }

  setOutputs(
    platform,
    {
      released: String(decision.released),
      version: decision.version,
      tag: decision.tag,
      sha,
      bump,
      previous: decision.previous,
      heal: String(heal.length > 0),
      "notes-file": files?.notesFile,
      "plan-file": files?.planFile,
    },
    "Nothing outside the plan folder was changed.",
  );
  const { ignored } = changes.range;
  addSummary(platform, summary(decision, { notes, ignored }), log);
  return decision;
}

async function planCommits(
  git: Git,
  { remaining }: Changes,
): Promise<PlanCommit[]> {
  const files = await git.changedFiles(remaining.map(({ sha }) => sha));
  return remaining.map((commit) =>
    planCommit(commit, files.get(commit.sha) ?? []),
  );
}

/** Undefined if the repository is not known, which only a dry run allows. */
function compareLink(
  { serverUrl, repository }: Platform["github"],
  { from, to }: { from: string; to: string },
): string | undefined {
  return repository && compareUrl({ serverUrl, repository, from, to });
}

/** On a laptop and on other CI systems, the remote tells which repository this is. */
export async function withRepository(
  github: Platform["github"],
  git: Git,
): Promise<Platform["github"]> {
  if (github.repository !== undefined) return github;
  const remote = (await git.originUrl()) ?? "";
  return { ...github, repository: repositoryOf(remote, github.serverUrl) };
}

export async function plannedSha(git: Git, cwd: string): Promise<string> {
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
