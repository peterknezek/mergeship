import { readdirSync, readFileSync } from "node:fs";

export interface ShellCommand {
  command: string;
  cwd: string;
  env: Record<string, string | undefined>;
  /** In milliseconds. */
  timeout: number;
  /** Called once for standard output and once for standard error. */
  openOutput(): { write(text: string): void; end(): void };
  /** Called when a signal ends this process before the command is done. */
  onInterrupt(): void;
}

export type ShellResult =
  | { state: "exited"; exitCode: number }
  | { state: "stopped"; signal: string }
  | { state: "timeout" };

const WINDOWS = process.platform === "win32";
const INTERRUPTS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** How long to wait for output after the command has ended. */
const LAST_OUTPUT = 1000;

/**
 * Runs a command line of the user in the shell, without input. Nothing that it started in the
 * background goes on when it ends or runs out of time, except a process that cut all ties to it.
 */
export async function runInShell({
  command,
  cwd,
  env,
  timeout,
  openOutput,
  onInterrupt,
}: ShellCommand): Promise<ShellResult> {
  const child = Bun.spawn(
    // The quotes are for cmd itself, which removes the outer ones.
    WINDOWS ? ["cmd", "/d", "/s", "/c", `"${command}"`] : ["sh", "-c", command],
    {
      cwd,
      env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      // Gives it a process group of its own, which can be killed as a whole.
      detached: !WINDOWS,
      windowsVerbatimArguments: true,
      windowsHide: true,
    },
  );

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killTree(child.pid);
  }, timeout);
  // In a group of its own, the command does not notice when a user or a CI job stops mergeship.
  const interrupt = (signal: NodeJS.Signals) => {
    killTree(child.pid);
    onInterrupt();
    stopListening();
    process.kill(process.pid, signal);
  };
  const stopListening = () => {
    for (const signal of INTERRUPTS) process.off(signal, interrupt);
  };
  for (const signal of INTERRUPTS) process.on(signal, interrupt);

  const readers = [child.stdout, child.stderr].map((stream) =>
    stream.getReader(),
  );
  const shown = Promise.all(
    readers.map(async (reader) => {
      const output = openOutput();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        output.write(decoder.decode(value, { stream: true }));
      }
      output.end();
    }),
  );
  try {
    await child.exited;
  } finally {
    clearTimeout(timer);
    stopListening();
  }
  if (!timedOut) killGroup(child.pid, "SIGKILL");

  // A process that got away can keep the output open for as long as it likes.
  const patience = setTimeout(() => {
    for (const reader of readers) reader.cancel().catch(() => {});
  }, LAST_OUTPUT);
  await shown;
  clearTimeout(patience);

  if (timedOut) return { state: "timeout" };
  return child.signalCode
    ? { state: "stopped", signal: String(child.signalCode) }
    : { state: "exited", exitCode: child.exitCode ?? -1 };
}

/** Kills a process that leads a group, and everything it started, also in other groups. */
function killTree(root: number): void {
  if (WINDOWS) {
    Bun.spawnSync(["taskkill", "/pid", String(root), "/T", "/F"], {
      stdio: ["ignore", "ignore", "ignore"],
    });
    return;
  }
  // Stopped processes cannot start others while the rest of the tree is looked up.
  const found = new Set<number>();
  let added = [root];
  while (added.length > 0) {
    for (const pid of added) {
      found.add(pid);
      killGroup(pid, "SIGSTOP");
      kill(pid, "SIGSTOP");
    }
    added = processes()
      .filter(({ pid, parent }) => found.has(parent) && !found.has(pid))
      .map(({ pid }) => pid);
  }
  for (const pid of found) {
    killGroup(pid, "SIGKILL");
    kill(pid, "SIGKILL");
  }
}

/** Does nothing if the process leads no group. */
function killGroup(leader: number, signal: NodeJS.Signals): void {
  if (!WINDOWS) kill(-leader, signal);
}

function kill(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch {
    // It has already ended.
  }
}

/** Empty if they cannot be listed. */
function processes(): { pid: number; parent: number }[] {
  // Linux images for containers often come without ps.
  if (process.platform === "linux")
    return readdirSync("/proc")
      .filter((name) => /^\d+$/.test(name))
      .flatMap((name) => {
        try {
          // Such as `12 (name) S 1 ...`, where the name can hold anything.
          const stat = readFileSync(`/proc/${name}/stat`, "utf8");
          const [, parent] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
          return [{ pid: Number(name), parent: Number(parent) }];
        } catch {
          return [];
        }
      });
  try {
    const { stdout } = Bun.spawnSync(["ps", "-A", "-o", "pid=,ppid="]);
    return stdout
      .toString()
      .trim()
      .split("\n")
      .map((line) => {
        const [pid, parent] = line.trim().split(/\s+/).map(Number);
        return { pid: pid ?? 0, parent: parent ?? 0 };
      });
  } catch {
    return [];
  }
}
