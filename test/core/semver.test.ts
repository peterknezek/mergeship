import { expect, test } from "bun:test";
import { compare, increment, type Version } from "../../src/core/semver.ts";

test("incrementing always yields a higher version", () => {
  const numbers = [0, 1, 9, 10, 99];
  for (const major of numbers) {
    for (const minor of numbers) {
      for (const patch of numbers) {
        const version: Version = [major, minor, patch];
        for (const part of ["major", "minor", "patch"] as const) {
          expect(compare(increment(version, part), version)).toBeGreaterThan(0);
        }
      }
    }
  }
});
