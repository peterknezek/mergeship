import { join } from "node:path";
import { readDataFile } from "../adapters/data-file.ts";
import { otherRegistry } from "../core/registry-choice.ts";
import { printable, withoutLogin } from "../core/text.ts";
import { ExitCode, MergeshipError } from "./errors.ts";
import type { Platform } from "./platform.ts";

/**
 * Refuses a project whose settings name another registry than mergeship uses, so that it never
 * checks one registry while a package manager publishes to another.
 */
export function checkRegistry(
  root: string,
  { name, content: manifest }: { name: string; content: unknown },
  { registry, variable }: Platform,
): void {
  const load = (file: string, parse: (text: string) => unknown): unknown => {
    const read = readDataFile(join(root, file), parse);
    if (read.state === "ready") return read.content;
    if (read.state === "missing") return undefined;
    throw new MergeshipError({
      exitCode: ExitCode.usage,
      what: `${file} cannot be read, so it is not known whether it names a registry: ${printable(read.reason)}`,
      next: `Correct ${file}, then run again.`,
    });
  };

  const other = otherRegistry(
    {
      manifest,
      npmrc: (load(".npmrc", String) ?? "") as string,
      bunfig: load("bunfig.toml", Bun.TOML.parse),
      pnpmWorkspace: load("pnpm-workspace.yaml", Bun.YAML.parse),
    },
    { name, registry: registry.url, variable },
  );
  if (!other) return;
  const address = printable(other.address);
  const own = withoutLogin(registry.url);
  const setting = `"publishConfig": { "registry": "${own}/" }`;
  throw new MergeshipError({
    exitCode: ExitCode.usage,
    what: `${other.source} names the registry ${address} for ${name}, but mergeship uses ${own}.`,
    next: `To use the registry of the project, set NPM_CONFIG_REGISTRY to it in every job. ${other.general ? `If the project only installs from there and publishes to ${own}, add ${setting} to package.json.` : `Otherwise correct ${other.source}.`}`,
  });
}
