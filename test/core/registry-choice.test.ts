import { expect, test } from "bun:test";
import {
  otherRegistry,
  type ProjectFiles,
} from "../../src/core/registry-choice.ts";

const NPM = "https://registry.npmjs.org";
const OTHER = "https://npm.example.com/a";

const choice = (files: ProjectFiles, name = "@octo/cat", registry = NPM) =>
  otherRegistry(files, {
    name,
    registry,
    variable: (name) => ({ HOST: "npm.example.com", SAME: NPM })[name],
  });
/** A general setting, which can be meant only for installs. */
const found = (source: string, address: string = OTHER) => ({
  source,
  address,
  general: true,
});
/** A setting for the scope or for publishing. */
const foundSpecial = (source: string, address: string = OTHER) => ({
  source,
  address,
  general: false,
});

for (const [name, files, expected] of [
  ["nothing", {}, undefined],
  [
    "files without a registry",
    {
      manifest: { publishConfig: { access: "public" } },
      npmrc: "save-exact=true\n",
      bunfig: { install: {} },
      pnpmWorkspace: { packages: [] },
    },
    undefined,
  ],
  [
    "files that are not tables",
    { manifest: null, bunfig: [], pnpmWorkspace: "x" },
    undefined,
  ],

  ["npmrc", { npmrc: `registry=${OTHER}` }, found(".npmrc")],
  ["npmrc, same", { npmrc: `registry = "${NPM}/"\n` }, undefined],
  [
    "npmrc, same with another spelling",
    { npmrc: "registry=HTTPS://Registry.npmjs.org:443//" },
    undefined,
  ],
  [
    "npmrc, not encrypted",
    { npmrc: "registry=http://registry.npmjs.org" },
    found(".npmrc", "http://registry.npmjs.org"),
  ],
  [
    "npmrc, commented out",
    { npmrc: `; registry=${OTHER}\n#registry=${OTHER}\n` },
    undefined,
  ],
  [
    "npmrc, the last one counts",
    { npmrc: `registry=${OTHER}\r\nregistry=${NPM}\r\n` },
    undefined,
  ],
  [
    "npmrc, in a section npm does not read",
    { npmrc: `[x]\nregistry=${OTHER}` },
    undefined,
  ],
  [
    "npmrc, scope",
    { npmrc: `@octo:registry='${OTHER}'` },
    foundSpecial(".npmrc"),
  ],
  ["npmrc, another scope", { npmrc: `@hub:registry=${OTHER}` }, undefined],
  [
    "npmrc, variable",
    { npmrc: `registry=https://\${HOST}/a` },
    found(".npmrc", `https://\${HOST}/a`),
  ],
  [
    "npmrc, variable that names the same",
    { npmrc: `registry=\${SAME}` },
    undefined,
  ],
  [
    "npmrc, unknown variable",
    { npmrc: `registry=\${NOPE}` },
    found(".npmrc", `\${NOPE}`),
  ],
  [
    "npmrc, unknown variable with a default",
    { npmrc: `registry=\${NOPE-${NPM}}` },
    undefined,
  ],
  [
    "npmrc, with a password",
    { npmrc: "registry=https://me:secret@npm.example.com/a" },
    found(".npmrc"),
  ],

  [
    "publishConfig",
    { manifest: { publishConfig: { registry: OTHER } } },
    foundSpecial("`publishConfig` in package.json"),
  ],
  [
    "publishConfig, scope",
    { manifest: { publishConfig: { "@octo:registry": OTHER } } },
    foundSpecial("`publishConfig` in package.json"),
  ],
  [
    "publishConfig, not text",
    { manifest: { publishConfig: { registry: 1 } } },
    foundSpecial("`publishConfig` in package.json", "1"),
  ],
  [
    "publishConfig wins over a mirror for installs",
    {
      manifest: { publishConfig: { registry: NPM } },
      npmrc: `registry=${OTHER}`,
    },
    undefined,
  ],
  [
    "publishConfig does not win over a scope",
    {
      manifest: { publishConfig: { registry: NPM } },
      npmrc: `@octo:registry=${OTHER}`,
    },
    foundSpecial(".npmrc"),
  ],

  [
    "bunfig",
    { bunfig: { install: { registry: OTHER } } },
    found("bunfig.toml"),
  ],
  [
    "bunfig, table",
    { bunfig: { install: { registry: { url: OTHER, token: "secret" } } } },
    found("bunfig.toml"),
  ],
  [
    "bunfig, scope",
    { bunfig: { install: { scopes: { octo: OTHER } } } },
    foundSpecial("bunfig.toml"),
  ],
  [
    "bunfig, scope with @",
    { bunfig: { install: { scopes: { "@octo": { url: OTHER } } } } },
    foundSpecial("bunfig.toml"),
  ],
  [
    "bunfig, only a token",
    { bunfig: { install: { scopes: { octo: { token: "secret" } } } } },
    undefined,
  ],
  [
    "pnpm",
    { pnpmWorkspace: { registries: { default: OTHER } } },
    found("pnpm-workspace.yaml"),
  ],
  [
    "pnpm, short",
    { pnpmWorkspace: { registry: OTHER } },
    found("pnpm-workspace.yaml"),
  ],
  [
    "pnpm, scope",
    { pnpmWorkspace: { registries: { "@octo": OTHER } } },
    foundSpecial("pnpm-workspace.yaml"),
  ],
] as [string, ProjectFiles, unknown][]) {
  test(`the registry in the project's settings: ${name}`, () => {
    expect(choice(files)).toEqual(expected as never);
  });
}

test("a scope means nothing to a package without one", () => {
  const files = {
    npmrc: `@octo:registry=${OTHER}`,
    bunfig: { install: { scopes: { octo: OTHER, undefined: OTHER } } },
  };
  expect(choice(files, "octo")).toBeUndefined();
});

test("the settings can also be right and the environment another", () => {
  expect(choice({ npmrc: `registry=${NPM}/` }, "cat", OTHER)).toEqual(
    found(".npmrc", `${NPM}/`),
  );
});
