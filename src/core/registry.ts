import { compare, parseStable, type Version } from "./semver.ts";
import type { Release } from "./version.ts";

/**
 * What the registry says about published versions, and which commit each was built from. The rule
 * is in docs/research/npm-publish-metadata.md.
 */

const PROVENANCE = "https://slsa.dev/provenance/v1";

export interface PublishedVersion {
  version: Version;
  /** Only a full SHA. Anything else is as good as missing. */
  gitHead: string | undefined;
  /** The registry has a provenance attestation that can be read. */
  attested: boolean;
  /** The hash of the package, as `sha512-<base64>`. */
  integrity: string | undefined;
}

export interface Attestation {
  predicateType: string;
  /** The decoded statement. */
  statement: unknown;
}

/** The stable versions in the full registry document, highest first. */
export function publishedVersions(document: unknown): PublishedVersion[] {
  return Object.entries(Object(Object(document).versions))
    .flatMap(([name, entry]) => {
      const version = parseStable(name);
      return version ? [readEntry(version, entry)] : [];
    })
    .sort((a, b) => compare(b.version, a.version));
}

/**
 * The version that the dist-tags name as `latest`, if it is stable and not among these. The full
 * document can come from a cache that does not have it yet.
 */
export function unlistedLatest(
  published: PublishedVersion[],
  distTags: unknown,
): Version | undefined {
  const { latest } = Object(distTags);
  const version = parseStable(String(latest));
  return version &&
    published.every((known) => compare(known.version, version) !== 0)
    ? version
    : undefined;
}

/** Adds a version to the others, which are sorted highest first. */
export function withVersion(
  published: PublishedVersion[],
  added: PublishedVersion,
): PublishedVersion[] {
  return [...published, added].sort((a, b) => compare(b.version, a.version));
}

/** Reads the registry entry of one version. */
export function readEntry(version: Version, entry: unknown): PublishedVersion {
  const { gitHead, dist } = Object(entry);
  const { integrity, attestations } = Object(dist);
  return {
    version,
    gitHead: fullSha(gitHead),
    attested: attestations?.provenance?.predicateType === PROVENANCE,
    integrity: typeof integrity === "string" ? integrity : undefined,
  };
}

/** The commit in the provenance attestation, unless anything about it is unexpected. */
export function attestedCommit(
  attestations: Attestation[],
  expected: {
    integrity: string | undefined;
    /** Such as `https://github.com/owner/repo`. */
    repositoryUrl: string;
  },
): string | undefined {
  const { statement } = Object(
    only(
      attestations.filter(({ predicateType }) => predicateType === PROVENANCE),
    ),
  );
  const { subject, predicate } = Object(statement);
  const published = Object(only(subject)).digest?.sha512;
  const source = Object(only(predicate?.buildDefinition?.resolvedDependencies));
  const uri = String(source.uri).toLowerCase();
  if (published === undefined || published !== sha512(expected.integrity))
    return undefined;
  if (!uri.startsWith(`git+${expected.repositoryUrl.toLowerCase()}@`))
    return undefined;
  return fullSha(source.digest?.gitCommit);
}

export interface PassedOver {
  version: Version;
  /** The commit it was built from, if that is known. */
  source: string | undefined;
}

export interface Search {
  /** The highest release tag in the planned SHA's history. */
  highestTag: Release | undefined;
  /** Highest first. */
  published: PublishedVersion[];
  /** The planned SHA and all its ancestors. */
  history: ReadonlySet<string>;
  prefix: string;
  /** Asked only as often as needed, because the answer can take a request. */
  sourceOf(published: PublishedVersion): Promise<string | undefined>;
}

/**
 * The highest of the release tags and the versions built from this history. Also gives the higher
 * versions on the registry that do not count.
 */
export async function findLastRelease({
  highestTag,
  published,
  history,
  prefix,
  sourceOf,
}: Search): Promise<{
  last: Release | undefined;
  passedOver: PassedOver[];
}> {
  const passedOver: PassedOver[] = [];
  for (const candidate of published) {
    const { version } = candidate;
    if (highestTag && compare(version, highestTag.version) <= 0) break;
    const source = await sourceOf(candidate);
    if (source !== undefined && history.has(source)) {
      const tag = `${prefix}${version.join(".")}`;
      return { last: { version, tag, sha: source }, passedOver };
    }
    passedOver.push({ version, source });
  }
  return { last: highestTag, passedOver };
}

function only(list: unknown): unknown {
  return Array.isArray(list) && list.length === 1 ? list[0] : undefined;
}

/** The value, if it is a full SHA. */
export function fullSha(value: unknown): string | undefined {
  return typeof value === "string" &&
    /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value)
    ? value
    : undefined;
}

/** The hexadecimal form of `sha512-<base64>`. */
function sha512(integrity: string | undefined): string | undefined {
  const [, encoded] =
    /^sha512-([A-Za-z0-9+/]{86}==)$/.exec(integrity ?? "") ?? [];
  return encoded && Uint8Array.fromBase64(encoded).toHex();
}
