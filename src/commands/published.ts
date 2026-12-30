import { join } from "node:path";
import { readDataFile } from "../adapters/data-file.ts";
import { RequestFailed } from "../adapters/http.ts";
import { openRegistry, type Registry } from "../adapters/registry.ts";
import { readPackage } from "../core/package.ts";
import {
  attestedCommit,
  type PublishedVersion,
  publishedVersions,
  readEntry,
  unlistedLatest,
  withVersion,
} from "../core/registry.ts";
import { parseStable, type Version } from "../core/semver.ts";
import { printable } from "../core/text.ts";
import { ExitCode, MergeshipError, remoteFailure } from "./errors.ts";
import type { Log } from "./log.ts";
import type { Platform } from "./platform.ts";
import { checkRegistry } from "./registry-choice.ts";
import type { Settings } from "./settings.ts";

export type PublishedPackage = ReturnType<typeof openPackage>;

/**
 * The package in `root`, as the registry knows it. Refuses one that cannot be published, and one
 * whose own settings name another registry.
 */
export function openPackage(root: string, platform: Platform) {
  const manifest = loadManifest(root);
  checkRegistry(root, manifest, platform);
  return openNamed(manifest.name, platform);
}

/** The same, or undefined if publishing is disabled. */
export function openIfPublished(
  root: string,
  settings: Settings,
  platform: Platform,
): PublishedPackage | undefined {
  return settings["publish.registry"] === "none"
    ? undefined
    : openPackage(root, platform);
}

/** A package as the registry knows it, for a command that has no checkout. */
export function openNamed(name: string, { registry, github }: Platform) {
  const npm = openRegistry(registry);

  async function ask<T>(question: (npm: Registry) => Promise<T>): Promise<T> {
    try {
      return await question(npm);
    } catch (error) {
      if (!(error instanceof RequestFailed)) throw error;
      const { status } = error;
      if (status !== 401 && status !== 403) throw remoteFailure(error);
      if (registry.token !== undefined) throw tokenRejected(status);
      throw new MergeshipError({
        exitCode: ExitCode.preflight,
        what: `The registry does not show ${name} without a token (${status}).`,
        next: "Pass a token that can read the package as NPM_TOKEN, then run again.",
      });
    }
  }

  /** One stable version, or undefined if the registry does not show it, or not yet. */
  async function find(version: string): Promise<PublishedVersion | undefined> {
    const entry = await ask((npm) => npm.version(name, version));
    return entry && readEntry(parseStable(version) as Version, entry);
  }

  return {
    name,
    find,

    /**
     * The stable versions, highest first. A version that is not the latest one, and that was
     * published in the last minutes, can be missing.
     */
    async versions(log: Log): Promise<PublishedVersion[]> {
      const document = await ask((npm) => npm.document(name));
      const listed = publishedVersions(document);
      const answer = await ask((npm) => npm.distTags(name));
      if (!("tags" in answer)) {
        // Without a document, the package was never published.
        if (document)
          log.info(
            `registry      gives no dist-tags (${answer.status}), so its list cannot be checked for newer versions`,
          );
        return listed;
      }
      const latest = unlistedLatest(listed, answer.tags);
      if (!latest) return listed;
      const added = await find(latest.join("."));
      if (added) return withVersion(listed, added);
      throw new MergeshipError({
        exitCode: ExitCode.remote,
        what: `The registry names ${latest.join(".")} as the latest version of ${name}, but does not show it.`,
        next: "If it was published some minutes ago, wait and run again. If it was deleted, correct the dist-tag `latest`.",
      });
    },

    /** The commit a version was built from, or undefined if the registry does not say. */
    async sourceOf(published: PublishedVersion): Promise<string | undefined> {
      const { version, gitHead, attested, integrity } = published;
      // Without a repository to compare with, no attestation can be accepted.
      if (gitHead !== undefined || !attested || !github.repository)
        return gitHead;
      const attestations = await ask((npm) =>
        npm.attestations(name, version.join(".")),
      );
      return attestedCommit(attestations, {
        integrity,
        repositoryUrl: `${github.serverUrl}/${github.repository}`,
      });
    },

    /** Refuses a token that the registry rejects. Without a token there is nothing to check. */
    async checkToken(): Promise<void> {
      if (registry.token === undefined) return;
      if (!(await ask((npm) => npm.acceptsToken()))) throw tokenRejected(401);
    },

    /** Refuses a workflow that the registry does not trust to publish this package. */
    async checkTrust(idToken: string): Promise<void> {
      const { refused } = await ask((npm) => npm.trusts(name, idToken));
      if (refused === undefined) return;
      throw new MergeshipError({
        exitCode: ExitCode.preflight,
        what: `The registry does not trust this workflow to publish ${name} (${printable(refused)}).`,
        next: "Check on npm that this repository and workflow file are a trusted publisher of the package, then run the job again. Only a package that exists can have one, so publish its first version with a token.",
      });
    },
  };
}

function tokenRejected(status: number): MergeshipError {
  return new MergeshipError({
    exitCode: ExitCode.preflight,
    what: `The registry rejected the token (${status}). It may have expired.`,
    next: "Renew the token in NPM_TOKEN or NODE_AUTH_TOKEN, then run again.",
  });
}

export interface Manifest {
  name: string;
  /** Everything in package.json, unchecked. */
  content: unknown;
}

/** Reads package.json. Refuses one that cannot be published. */
export function loadManifest(root: string): Manifest {
  const path = join(root, "package.json");
  const refuse = (what: string) =>
    new MergeshipError({
      exitCode: ExitCode.preflight,
      what,
      next: 'Correct package.json. If this project is not published to npm, set `registry = "none"` under `[publish]` in mergeship.toml.',
    });

  const file = readDataFile(path, JSON.parse);
  switch (file.state) {
    case "missing":
      throw refuse(`There is no package.json in ${printable(root)}.`);
    case "unreadable":
      throw refuse(
        `${printable(path)} cannot be read: ${printable(file.reason)}`,
      );
    case "invalid":
      throw refuse(
        `${printable(path)} is not valid JSON: ${printable(file.reason)}`,
      );
    case "ready": {
      const read = readPackage(file.content);
      if ("problem" in read)
        throw refuse(`${printable(path)} ${read.problem}.`);
      return { name: read.name, content: file.content };
    }
  }
}
