import { expect, test } from "bun:test";
import { makeLatest } from "../../src/core/latest.ts";

for (const [tag, version, latest, expected] of [
  ["v1.3.0", "1.3.0", undefined, "true"],
  ["v1.3.0", "1.3.0", "v1.2.9", "true"],
  ["v1.10.0", "1.10.0", "v1.9.0", "true"],
  ["v1.3.0", "1.3.0", "v1.3.0", "true"],
  ["v1.3.0", "1.3.0", "v2.0.0", "false"],
  ["1.3.0", "1.3.0", "2.0.0", "false"],
  // Not a release tag of this prefix, so GitHub decides.
  ["v1.3.0", "1.3.0", "nightly", "legacy"],
  ["v1.3.0", "1.3.0", "1.2.0", "legacy"],
] as const) {
  test(`${tag} after ${latest} sends ${expected}`, () => {
    expect(makeLatest({ tag, version }, latest)).toBe(expected);
  });
}
