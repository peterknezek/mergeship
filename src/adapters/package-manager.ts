import { join } from "node:path";
import type { PackageManager } from "../core/publisher.ts";
import { fileExists, readText, withTempFolder, writeText } from "./files.ts";

export interface Finished {
  exitCode: number;
  /** What it printed. It holds text from the project and the registry, so it is untrusted. */
  output: string;
}

export interface Upload {
  /** The program that uploads. */
  tool: PackageManager;
  /** The project, in which a tool that takes no tarball packs too. */
  cwd: string;
  /** Publish this file and not the project. Only npm is used this way. */
  tarball?: string | undefined;
  name: string;
  registry: { url: string; token: string | undefined };
  access: "public" | "restricted";
  /** Undefined leaves it to the tool. */
  provenance: boolean | undefined;
  environment: Environment;
}

/** The variables that a package manager inherits. */
export type Environment = Record<string, string | undefined>;

/** The version of an installed package manager, or undefined if there is none. */
export async function versionOf(
  tool: PackageManager,
  cwd: string,
  environment: Environment,
): Promise<string | undefined> {
  const args = ["--version"];
  const { exitCode, output } = await run(tool, args, { cwd, environment });
  return exitCode === 0 ? /^\d+\.\d+\.\d+\S*$/m.exec(output)?.[0] : undefined;
}

/** Packs the project with Bun, which replaces `workspace:` versions. */
export async function packWithBun(
  cwd: string,
  folder: string,
  environment: Environment,
): Promise<Finished & { tarball: string }> {
  const tarball = join(folder, "package.tgz");
  const args = ["pm", "pack", "--filename", tarball];
  return { ...(await run("bun", args, { cwd, environment })), tarball };
}

/**
 * Uploads a version as `latest`, at most once. The registry is named in every way the tool needs,
 * so that no file on this machine can send the package elsewhere. The exception is
 * `publishConfig`, which wins over any flag in pnpm and for a scope in Bun: the caller must have
 * checked it. A token is passed only in the environment. Files and flags only name its variable.
 */
export async function upload(options: Upload): Promise<Finished> {
  const { tool, cwd, tarball, name, access, provenance, environment } = options;
  const { url, token } = options.registry;
  const registry = `${url}/`;
  const scope = /^@[^/]+/.exec(name)?.[0];
  const args = [
    "publish",
    ...(tarball === undefined ? [] : [tarball]),
    `--registry=${registry}`,
    `--access=${access}`,
    "--tag=latest",
  ];
  const login = `${registry.replace(/^https?:/, "")}:_authToken`;
  const env = {
    // npm and pnpm would send a failed upload again.
    npm_config_fetch_retries: "0",
    pnpm_config_fetch_retries: "0",
    npm_config_update_notifier: "false",
    ...(token !== undefined && {
      [`npm_config_${login}`]: token,
      [`pnpm_config_${login}`]: token,
      BUN_CONFIG_TOKEN: token,
    }),
  };

  if (tool === "bun") {
    if (scope === undefined) return run(tool, args, { cwd, environment, env });
    return withTempFolder((folder) => {
      const config = join(folder, "bunfig.toml");
      const address = JSON.stringify(registry);
      // Bun fills in the variable, so the token is not on the disk.
      writeText(
        config,
        `[install.scopes]\n"${scope.slice(1)}" = { url = ${address}, token = "$BUN_CONFIG_TOKEN" }\n`,
      );
      return run(tool, [...args, `--config=${config}`], {
        cwd,
        environment,
        env,
      });
    });
  }
  if (provenance !== undefined)
    args.push(provenance ? "--provenance" : "--no-provenance");
  if (tool === "pnpm") {
    // The stamp makes the working copy differ from the commit.
    args.push("--no-git-checks");
    if (scope !== undefined) {
      args.push(`--config.${scope}:registry=${registry}`);
      // pnpm 10 lets npm publish and does not pass that flag on to it.
      Object.assign(env, { [`npm_config_${scope}:registry`]: registry });
    }
  } else if (scope !== undefined) args.push(`--${scope}:registry=${registry}`);
  if (token === undefined) return run(tool, args, { cwd, environment, env });
  // The login in the environment wins over a login in the project. But it gets lost if the tool
  // starts through a shell script, as a pnpm does that pnpm installed: the shell of Debian and
  // Ubuntu drops variables with such a name. So the settings of the user have the login as well.
  return withTempFolder((folder) => {
    const settings = join(folder, "npmrc");
    writeText(
      settings,
      `${userSettings(environment)}\n${login}=\${BUN_CONFIG_TOKEN}\n`,
    );
    return run(tool, args, {
      cwd,
      environment,
      env: { ...env, npm_config_userconfig: settings },
    });
  });
}

/** The text of the user's own .npmrc, which can hold a proxy or a certificate. */
function userSettings(environment: Environment): string {
  const named = Object.entries(environment).find(
    ([name, value]) => /^npm_config_userconfig$/i.test(name) && value,
  )?.[1];
  const home =
    environment[process.platform === "win32" ? "USERPROFILE" : "HOME"];
  const file = named ?? (home && join(home, ".npmrc"));
  return file && fileExists(file) ? readText(file) : "";
}

async function run(
  tool: PackageManager,
  args: string[],
  {
    cwd,
    environment,
    env = {},
  }: {
    cwd: string;
    environment: Environment;
    /** What to add to the environment. */
    env?: Record<string, string>;
  },
): Promise<Finished> {
  const program = Bun.which(tool, { PATH: environment.PATH ?? "" });
  if (program === null) return { exitCode: 127, output: "" };
  // Settings are not case-sensitive, so one that is there in capitals must not stay.
  const names = new Set(Object.keys(env).map((name) => name.toLowerCase()));
  const inherited = Object.entries(environment).filter(
    ([name]) => !names.has(name.toLowerCase()),
  );
  const start = () =>
    Bun.spawn([program, ...args], {
      cwd,
      env: { ...Object.fromEntries(inherited), ...env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
  let child: ReturnType<typeof start>;
  try {
    child = start();
  } catch (error) {
    // Such as pnpm if its install script was not allowed to run.
    return { exitCode: 126, output: (error as Error).message };
  }
  const [stdout, stderr, exitCode] = await Promise.all([
    child.stdout.text(),
    child.stderr.text(),
    child.exited,
  ]);
  return { exitCode, output: `${stdout}\n${stderr}`.trim() };
}
