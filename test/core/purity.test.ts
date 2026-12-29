import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const CORE = join(import.meta.dir, "../../src/core");

// Type checking catches `process`, `Bun` and files outside core, but not packages.
for (const file of readdirSync(CORE).filter((name) => name.endsWith(".ts"))) {
  test(`core/${file} imports only core`, async () => {
    const source = readFileSync(join(CORE, file), "utf8");
    const imports = source.matchAll(
      /\b(?:from|import)\s*\(?\s*["'`]([^"'`]+)["'`]/g,
    );
    for (const [, specifier] of imports)
      expect(specifier).toMatch(/^\.\/[\w-]+\.ts$/);
    // Loading every file puts it in the coverage report, even if no other test uses it.
    await import(join(CORE, file));
  });
}
