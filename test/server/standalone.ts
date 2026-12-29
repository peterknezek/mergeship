import { join } from "node:path";

/**
 * Starts `main.ts` in its own process, where it answers even while a test blocks its thread. It
 * ends with this process at the latest.
 */
export async function startStandalone(...args: string[]) {
  const child = Bun.spawn(
    [process.execPath, join(import.meta.dir, "main.ts"), "--attached", ...args],
    { stdin: "pipe", stdout: "pipe", stderr: "inherit" },
  );
  child.unref();
  const lines = child.stdout.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = "";
  async function nextLine(): Promise<string> {
    while (!buffered.includes("\n")) {
      const { value, done } = await lines.read();
      if (done) throw new Error("The local server ended.");
      buffered += value;
    }
    const end = buffered.indexOf("\n");
    const line = buffered.slice(0, end);
    buffered = buffered.slice(end + 1);
    return line;
  }
  return { url: await nextLine(), nextLine, stop: () => child.kill() };
}
