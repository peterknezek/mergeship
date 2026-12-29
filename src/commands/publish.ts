import { join } from "node:path";
import { fileExists, withTempFolder } from "../adapters/files.ts";
import { openGit } from "../adapters/git.ts";
import {
  type Finished,
  packWithBun,
  type Upload,
  upload,
  versionOf,
} from "../adapters/package-manager.ts";
import { higherRelease, type Look, standingOf } from "../core/new-version.ts";
import { publishSummary } from "../core/outputs.ts";
import {
  choosePublisher,
  detectManager,
  LOCKFILE_NAMES,
  type PackageManager,
  provenanceProblem,
} from "../core/publisher.ts";
import { parseStable } from "../core/semver.ts";
import { printable } from "../core/text.ts";
import { addSummary, setOutputs } from "./actions.ts";
import { awaitVersion, lookFor } from "./confirm.ts";
import { ExitCode, MergeshipError } from "./errors.ts";
import { checkIdentity, type Identity } from "./identity.ts";
import type { Log } from "./log.ts";
import { openPlanDir } from "./plan-dir.ts";
import type { Platform } from "./platform.ts";
import {
  loadManifest,
  type Manifest,
  openPackage,
  type PublishedPackage,
} from "./published.ts";
import type { Settings } from "./settings.ts";
import { checkedOut, stampFiles } from "./stamp.ts";

export interface PublishOptions {
  /** The repository root. */
  cwd: string;
  settings: Settings;
  /** Where the plan files are. Not read if the version is given. */
  planDir: string;
  platform: Platform;
  version: string | undefined;
  log: Log;
}

export interface PublishResult {
  /** `skipped` if there was nothing to do. */
  published: true | "skipped";
  /** Why nothing was done. */
  reason?: string;
  name?: string;
  /** The version that is on the registry now. */
  version?: string;
  sha?: string;
}

/** What is to be published. */
interface Candidate {
  /** Such as `name@1.3.0`. */
  label: string;
  version: string;
  sha: string;
}

/** Waits between the looks at the registry after an upload, in milliseconds: a minute in all. */
const PAUSES = [1000, 2000, 4000, 8000, 15_000, 30_000];

/** Publishes the planned version of the project once. Safe to run again after any failure. */
export async function publish(options: PublishOptions): Promise<PublishResult> {
  const { cwd, settings, platform, log } = options;
  const skip = (reason: string): PublishResult => {
    log.info(reason);
    setOutputs(platform, { published: "skipped" }, "Nothing was changed.");
    return { published: "skipped", reason };
  };
  if (settings["publish.registry"] === "none")
    return skip("Nothing is published, because publishing is disabled.");

  const wanted = readVersion(options);
  if ("reason" in wanted) return skip(wanted.reason);
  const { version } = wanted;
  const sha = await checkedOut(openGit(cwd), cwd);
  const published = openPackage(cwd, platform);
  const { name } = published;
  checkPlanned(wanted, { name, sha });
  const release: Candidate = { label: `${name}@${version}`, version, sha };

  const already = await isPublished(published, release);
  if (already) log.info(`published     ${release.label}, already before`);
  else {
    await checkNotOutdated(published, release, log);
    await stampAndUpload(options, published, release);
  }
  setOutputs(
    platform,
    { published: already ? "skipped" : "true" },
    `${release.label} is published.`,
  );
  addSummary(platform, publishSummary(name, { ...release, already }), log);
  return { published: already ? "skipped" : true, name, version, sha };
}

interface Wanted {
  version: string;
  /** Missing if the version did not come from a plan. */
  plan?: { sha: string; package: string | null };
}

function readVersion({
  version,
  planDir,
}: PublishOptions): Wanted | { reason: string } {
  if (version !== undefined) {
    if (parseStable(version)) return { version };
    throw new MergeshipError({
      exitCode: ExitCode.usage,
      what: `--version must be a stable version such as 1.3.0, but is "${printable(version)}".`,
      next: "Pass the output `version` of plan, or leave the flag out to use the plan.",
    });
  }
  const plan = openPlanDir(planDir).readPlan();
  return plan.released && plan.version !== undefined
    ? { version: plan.version, plan }
    : { reason: printable(plan.reason ?? "There is nothing to release.") };
}

/** Refuses to publish anything but what was planned. */
function checkPlanned(
  { version, plan }: Wanted,
  { name, sha }: { name: string; sha: string },
): void {
  if (!plan) return;
  if (plan.package !== name)
    throw new MergeshipError({
      exitCode: ExitCode.usage,
      what: `The plan is for ${plan.package === null ? "a project that is not published" : `the package ${plan.package}`}, but this is ${name}.`,
      next: "Name the folder of the right plan with --plan-dir, and use the same settings in every job.",
    });
  if (plan.sha !== sha)
    throw new MergeshipError({
      exitCode: ExitCode.invariant,
      what: `${version} was planned for commit ${plan.sha}, but ${sha} is checked out.`,
      next: "Check out the output `sha` of plan before the build, then run again.",
    });
}

/** Refuses a version that is taken by another commit. */
async function isPublished(
  published: PublishedPackage,
  { label, version, sha }: Candidate,
): Promise<boolean> {
  const look = await lookFor(published, version);
  const standing = standingOf(look, sha);
  if (standing === "free") return false;
  if (standing === "done") return true;
  throw new MergeshipError({
    exitCode: ExitCode.invariant,
    what:
      standing === "origin unknown"
        ? `${label} is already on the registry, which does not say which commit it was built from.`
        : `${label} is already on the registry, but was built from commit ${look.source} and not from ${sha}.`,
    next: "A version cannot be replaced. Find out how it was published, then release a new commit.",
  });
}

async function checkNotOutdated(
  published: PublishedPackage,
  { label, version }: Candidate,
  log: Log,
): Promise<void> {
  const found = higherRelease(version, await published.versions(log));
  if (!found) return;
  const higher = found.join(".");
  throw new MergeshipError({
    exitCode: ExitCode.invariant,
    what: `${label} was not published, because ${higher} is already released.`,
    next: `If this is an old pipeline that was run again, no action is needed: ${higher} contains its commits.`,
  });
}

async function stampAndUpload(
  { cwd, settings, platform, log }: PublishOptions,
  published: PublishedPackage,
  release: Candidate,
): Promise<void> {
  const manifest = loadManifest(cwd);
  const manager = projectManager(cwd, manifest, settings, log);
  const identity = await checkIdentity(published, platform);
  const provenance = wantProvenance(identity, settings, log);
  const publisher = await findPublisher({ cwd, platform }, manager, {
    trusted: identity.trusted,
    provenance: provenance === true,
  });
  if ("lacks" in publisher) {
    log.info(
      `publisher     npm publishes what bun packs, because bun has no ${publisher.lacks}`,
    );
    warnAboutScripts(manifest, log);
  } else log.info(`publisher     ${manager}`);

  // From here on the working copy is changed.
  stampFiles(cwd, release, log);
  const options: Omit<Upload, "tool"> = {
    cwd,
    name: published.name,
    registry: platform.registry,
    access: settings["publish.access"],
    provenance,
    environment: platform.environment,
  };
  if ("lacks" in publisher)
    await withTempFolder(async (folder) => {
      const { tarball, ...packed } = await packWithBun(
        cwd,
        folder,
        platform.environment,
      );
      report("bun", packed, log);
      if (packed.exitCode !== 0) throw notPacked(release, packed);
      const finished = await upload({ ...options, tool: "npm", tarball });
      report("npm", finished, log);
      await checkUpload("npm", finished, { published, release, identity });
    });
  else {
    const finished = await upload({ ...options, tool: manager });
    report(manager, finished, log);
    await checkUpload(manager, finished, { published, release, identity });
  }
  await confirm(published, release, log);
}

function projectManager(
  cwd: string,
  { content }: Manifest,
  settings: Settings,
  log: Log,
): PackageManager {
  const configured = settings["publish.package_manager"];
  if (configured !== undefined) return configured;
  const files = LOCKFILE_NAMES.filter((file) => fileExists(join(cwd, file)));
  const found = detectManager(files, Object(content).packageManager);
  if ("problem" in found)
    throw new MergeshipError({
      exitCode: ExitCode.usage,
      what: found.problem,
      next: "Remove the lockfile that is not used, or name one with --package-manager or `package_manager` under `[publish]` in mergeship.toml.",
    });
  log.info(`manager       ${found.manager} (${found.because})`);
  return found.manager;
}

/** True to ask for provenance, false to turn it off, and undefined to leave it to the tool. */
function wantProvenance(
  { trusted, claims }: Identity,
  settings: Settings,
  log: Log,
): boolean | undefined {
  if (!settings["publish.provenance"]) return false;
  const access = settings["publish.access"];
  const problem = provenanceProblem({ access, claims });
  if (problem !== undefined) {
    log.info(`provenance    off, because ${problem}`);
    return undefined;
  }
  // With trusted publishing npm and pnpm turn it on themselves if the package is public too.
  return trusted ? undefined : true;
}

async function findPublisher(
  { cwd, platform }: Pick<PublishOptions, "cwd" | "platform">,
  manager: PackageManager,
  needs: { trusted: boolean; provenance: boolean },
) {
  const [own, npm] = await Promise.all([
    versionOf(manager, cwd, platform.environment),
    versionOf("npm", cwd, platform.environment),
  ]);
  const versions = { npm, [manager]: own };
  const publisher = choosePublisher({ manager, versions, needs });
  if ("problem" in publisher)
    throw new MergeshipError({
      exitCode: ExitCode.usage,
      what: publisher.problem,
      next: "Install what is missing before this step, or choose another package manager with --package-manager.",
    });
  return publisher;
}

function warnAboutScripts({ content }: Manifest, log: Log): void {
  const scripts = Object(Object(content).scripts);
  const skipped = ["prepublishOnly", "publish", "postpublish"].filter(
    (name) => scripts[name] !== undefined,
  );
  if (skipped.length > 0)
    log.warn(
      `These scripts do not run, because npm publishes a finished package: ${skipped.join(", ")}. Run them in a step of their own.`,
    );
}

/** Shows what a package manager printed: all of it if it failed, and otherwise only on request. */
function report(
  tool: PackageManager,
  { exitCode, output }: Finished,
  log: Log,
): void {
  // No line starts with text from outside, because GitHub Actions could take it for a command.
  const lines = output
    .split(/\r\n|\r|\n/)
    .map((line) => `${tool}: ${printable(line)}`);
  const text = lines.join("\n");
  if (exitCode === 0) log.debug(text);
  else log.warn(`${tool} failed:\n${text}`);
}

function notPacked(
  { label }: Candidate,
  { exitCode }: Finished,
): MergeshipError {
  return new MergeshipError({
    exitCode: ExitCode.usage,
    what: `${label} could not be packed: bun ended with exit code ${exitCode}. Its output is above.`,
    state: "Nothing was published. Only the working copy was stamped.",
    next: "Fix the cause, then run again.",
  });
}

/** After a failed upload, looks once at the registry to tell what is there. Never sends again. */
async function checkUpload(
  tool: PackageManager,
  { exitCode }: Finished,
  {
    published,
    release,
    identity,
  }: { published: PublishedPackage; release: Candidate; identity: Identity },
): Promise<void> {
  if (exitCode === 0) return;
  const { label, version, sha } = release;
  const refuse = (state: string, next: string) =>
    new MergeshipError({
      exitCode: ExitCode.remote,
      what: `${tool} did not confirm the publish of ${label}: it ended with exit code ${exitCode}. Its output is above.`,
      state,
      next,
    });

  let look: Look;
  try {
    look = await lookFor(published, version);
  } catch (error) {
    if (!(error instanceof MergeshipError)) throw error;
    throw refuse(
      `It is not known whether ${label} arrived, because the registry does not answer.`,
      "Run publish again later. It first looks whether the version is there.",
    );
  }
  const standing = standingOf(look, sha);
  if (standing === "done")
    throw refuse(
      `${label} is on the registry all the same, built from this commit.`,
      "Run publish again. It sees that the version is there and succeeds.",
    );
  if (standing !== "free")
    throw refuse(
      `${label} is on the registry, but not from this commit.`,
      "Another run was faster. Give the workflow a `concurrency` group, and let the next merge plan again.",
    );
  const cause = identity.trusted
    ? "If the output names a login or a permission, check the trusted publisher of the package on npm."
    : "If the output names a login or a permission, check that the token may publish this package without a one-time password.";
  throw refuse(
    `The registry does not show ${label}. Only the working copy was stamped.`,
    `${cause} Then run publish again.`,
  );
}

async function confirm(
  published: PublishedPackage,
  { label, version, sha }: Candidate,
  log: Log,
): Promise<void> {
  log.info(`uploaded      ${label}`);
  let outage: string | undefined;
  const look = async (): Promise<Look> => {
    outage = undefined;
    try {
      return await lookFor(published, version);
    } catch (error) {
      // The upload is done, so an outage now is one more reason to wait.
      if (!(error instanceof MergeshipError)) throw error;
      outage = error.message.split("\n")[0];
      return { found: false };
    }
  };
  // The commit comes with the version, so waiting does not help if it is missing.
  const isEnough = ({ found }: Look) => found;
  const { found, source } = await awaitVersion(
    label,
    look,
    isEnough,
    PAUSES,
    log,
  );
  if (source === sha) {
    log.info(`published     ${label}`);
    return;
  }
  const refuse = (what: string, next: string) =>
    new MergeshipError({
      exitCode: outage === undefined ? ExitCode.invariant : ExitCode.remote,
      what,
      state: `${label} was uploaded, and is probably published. Nothing was tagged.`,
      next,
    });
  if (found)
    throw refuse(
      source === undefined
        ? `The registry does not say which commit ${label} was built from.`
        : `The registry says that ${label} was built from commit ${source}, not from ${sha}.`,
      "Look at the version on the registry. Do not finalize before it is clear where it came from.",
    );
  throw refuse(
    outage ?? `The registry does not show ${label} after a minute.`,
    "Wait some minutes, then run publish again. It first looks whether the version is there.",
  );
}
