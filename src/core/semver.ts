/** A stable version: no pre-release or build part. */
export type Version = readonly [major: number, minor: number, patch: number];

const STABLE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function parseStable(text: string): Version | undefined {
  const match = STABLE.exec(text);
  if (!match) return undefined;
  const version = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ] as const;
  return version.every(Number.isSafeInteger) ? version : undefined;
}

/** Negative when `a` is lower than `b`, positive when it is higher. */
export function compare(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export function increment(
  version: Version,
  part: "major" | "minor" | "patch",
): Version {
  const [major, minor, patch] = version;
  switch (part) {
    case "major":
      return [major + 1, 0, 0];
    case "minor":
      return [major, minor + 1, 0];
    case "patch":
      return [major, minor, patch + 1];
  }
}
