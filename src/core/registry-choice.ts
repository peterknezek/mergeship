import { withoutLogin } from "./text.ts";

/** The parsed files in which a project can name a registry. Missing if there is no such file. */
export interface ProjectFiles {
  /** package.json */
  manifest?: unknown;
  /** The text of .npmrc */
  npmrc?: string;
  /** bunfig.toml */
  bunfig?: unknown;
  /** pnpm-workspace.yaml */
  pnpmWorkspace?: unknown;
}

export interface OtherRegistry {
  /** The file that names it. */
  source: string;
  /** As the file has it, but without a password. */
  address: string;
  /** It is for every package, so `publishConfig.registry` would win over it. */
  general: boolean;
}

export interface Expected {
  /** The name of the package. */
  name: string;
  /** The address that mergeship uses. */
  registry: string;
  /** Reads an environment variable, because .npmrc can name some. */
  variable(name: string): string | undefined;
}

/**
 * A registry in the project's settings that is not the expected one. Package managers follow these
 * settings, and not all of them let a flag win. They also disagree about the order, so every
 * setting that could apply must be right, with one exception: `publishConfig.registry` is made for
 * publishing, so next to it the general registry is only where installs come from.
 */
export function otherRegistry(
  { manifest, npmrc = "", bunfig, pnpmWorkspace }: ProjectFiles,
  { name, registry, variable }: Expected,
): OtherRegistry | undefined {
  const scope = /^@[^/]+/.exec(name)?.[0];
  const publishConfig = Object(Object(manifest).publishConfig);
  const npm = readNpmrc(npmrc);
  const { registry: bunRegistry, scopes } = Object(Object(bunfig).install);
  const { registry: pnpmRegistry, registries } = Object(pnpmWorkspace);

  const inPackage = "`publishConfig` in package.json";
  const general: [source: string, value: unknown][] = [
    [".npmrc", npm.registry],
    ["bunfig.toml", urlOf(bunRegistry)],
    ["pnpm-workspace.yaml", pnpmRegistry],
    ["pnpm-workspace.yaml", Object(registries).default],
  ];
  const settings: typeof general = [
    [inPackage, publishConfig.registry],
    ...(publishConfig.registry === undefined ? general : []),
  ];
  if (scope !== undefined)
    settings.push(
      [inPackage, publishConfig[`${scope}:registry`]],
      [".npmrc", npm[`${scope}:registry`]],
      ["bunfig.toml", urlOf(Object(scopes)[scope])],
      ["bunfig.toml", urlOf(Object(scopes)[scope.slice(1)])],
      ["pnpm-workspace.yaml", Object(registries)[scope]],
    );

  const wanted = normalized(registry);
  for (const entry of settings) {
    const [source, value] = entry;
    if (value === undefined) continue;
    const address = String(value);
    if (normalized(expand(address, variable)) !== wanted)
      return {
        source,
        address: withoutLogin(address),
        general: general.some((setting) => setting === entry),
      };
  }
  return undefined;
}

/** Bun takes an address, or a table with an address and a login. */
function urlOf(setting: unknown): unknown {
  return typeof setting === "object" ? Object(setting).url : setting;
}

/** The settings outside of any section. The last one with a name counts. */
function readNpmrc(text: string): Record<string, string> {
  const [settings = ""] = text.split(/^\s*\[/m);
  return Object.fromEntries(
    settings.split(/\r?\n/).flatMap((line) => {
      const [, key, value = ""] =
        /^\s*([^;#\s=][^=]*?)\s*=\s*(.*?)\s*$/.exec(line) ?? [];
      return key === undefined
        ? []
        : [[unquoted(key), unquoted(value)] as const];
    }),
  );
}

function unquoted(text: string): string {
  return text.replace(/^(["'])(.*)\1$/, "$2");
}

/** Fills in `${NAME}` and `${NAME-default}` as npm does. An unknown variable stays as it is. */
function expand(text: string, variable: Expected["variable"]): string {
  return text.replace(
    /\$\{([^}?-]+)(?:-([^}]*)|\?)?\}/g,
    (whole, name, standard) => variable(name) ?? standard ?? whole,
  );
}

/** Without what makes no difference: a login, the letter case of the host, a default port. */
function normalized(address: string): string {
  const [, scheme = "", host = "", port, path = ""] =
    /^(https?):\/\/(?:[^/@]*@)?([^/:]+)(?::(\d+))?(\/.*)?$/i.exec(
      address.trim(),
    ) ?? [];
  if (scheme === "") return address;
  const protocol = scheme.toLowerCase();
  const standard = protocol === "https" ? "443" : "80";
  return `${protocol}://${host.toLowerCase()}:${port ?? standard}${path.replace(/\/+$/, "")}`;
}
