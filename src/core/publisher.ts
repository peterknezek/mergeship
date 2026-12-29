/** Which program publishes, and with what. From docs/research/npm-publish-metadata.md. */

export type PackageManager = "bun" | "npm" | "pnpm";

const LOCKFILES: readonly [file: string, manager: PackageManager][] = [
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["npm-shrinkwrap.json", "npm"],
  ["package-lock.json", "npm"],
];

export const LOCKFILE_NAMES = LOCKFILES.map(([file]) => file);

/** Finds the package manager of a project from its files and `packageManager` in package.json. */
export function detectManager(
  files: readonly string[],
  packageManager: unknown,
): { manager: PackageManager; because: string } | { problem: string } {
  const found = LOCKFILES.filter(([file]) => files.includes(file));
  const [first] = found;
  if (first && found.every(([, manager]) => manager === first[1]))
    return { manager: first[1], because: first[0] };

  const [, named] = /^(bun|npm|pnpm)@/.exec(String(packageManager)) ?? [];
  if (named !== undefined)
    return {
      manager: named as PackageManager,
      because: "`packageManager` in package.json",
    };
  if (!first) return { manager: "npm", because: "no lockfile" };
  return {
    problem: `The package manager is not clear, because there is ${found.map(([file]) => file).join(" and ")}.`,
  };
}

/** What a publish needs beyond a token. */
export interface Needs {
  trusted: boolean;
  provenance: boolean;
}

export interface PublisherQuestion {
  manager: PackageManager;
  /** Missing if it is not installed. */
  versions: Partial<Record<PackageManager, string | undefined>>;
  needs: Needs;
}

export type Publisher =
  | { use: "direct" }
  /** The package manager only packs, and npm publishes the tarball. */
  | { use: "pack"; lacks: string }
  | { problem: string };

/** Uses the project's own package manager if it can do what is needed, and npm otherwise. */
export function choosePublisher({
  manager,
  versions,
  needs,
}: PublisherQuestion): Publisher {
  const version = versions[manager];
  if (version === undefined)
    return { problem: `${manager} is not installed, or cannot be run.` };
  const npm = npmProblem(versions.npm, needs);

  if (manager === "bun") {
    if (!needs.trusted && !needs.provenance) return { use: "direct" };
    const lacks = needs.trusted ? "trusted publishing" : "provenance";
    if (npm === undefined) return { use: "pack", lacks };
    return {
      problem: `bun has no ${lacks}, so npm must publish, and ${npm}`,
    };
  }
  if (manager === "pnpm") {
    if (isAtLeast(version, [11, 0, 0])) return { use: "direct" };
    if (needs.provenance && !isAtLeast(version, [8, 4, 0]))
      return {
        problem: `pnpm ${version} has no provenance. It needs pnpm 8.4.0 or newer.`,
      };
    if (npm !== undefined)
      return { problem: `pnpm ${version} publishes with npm, and ${npm}` };
    return { use: "direct" };
  }
  return npm === undefined ? { use: "direct" } : { problem: npm };
}

function npmProblem(
  version: string | undefined,
  { trusted, provenance }: Needs,
): string | undefined {
  if (version === undefined) return "npm is not installed, or cannot be run.";
  if (trusted && !isAtLeast(version, [11, 5, 1]))
    return `npm ${version} has no trusted publishing. It needs npm 11.5.1 or newer.`;
  if (provenance && !isAtLeast(version, [9, 5, 0]))
    return `npm ${version} has no provenance. It needs npm 9.5.0 or newer.`;
  return undefined;
}

function isAtLeast(version: string, wanted: readonly number[]): boolean {
  const parts = version.split(/[.+-]/).map(Number);
  const different = wanted.findIndex((part, i) => part !== parts[i]);
  return (
    different === -1 ||
    (parts[different] as number) > (wanted[different] as number)
  );
}

/** What GitHub says about the workflow in an ID token. Empty if it cannot be read. */
export function idTokenClaims(token: string): Record<string, unknown> {
  try {
    const bytes = Uint8Array.fromBase64(token.split(".")[1] as string, {
      alphabet: "base64url",
    });
    const text = String.fromCharCode(...bytes);
    return { ...JSON.parse(text) };
  } catch {
    return {};
  }
}

/** Why there can be no provenance, or undefined if there can. */
export function provenanceProblem({
  access,
  claims,
}: {
  access: "public" | "restricted";
  /** Missing without an ID token. */
  claims: Record<string, unknown> | undefined;
}): string | undefined {
  if (access !== "public") return "the package is restricted";
  if (!claims) return "this is not a GitHub job with `id-token: write`";
  if (claims.repository_visibility !== "public")
    return "the repository is not public";
  if (claims.runner_environment === "self-hosted")
    return "npm does not accept it from an own runner";
  return undefined;
}
