import { readFileSync } from "node:fs";

export type DataFile =
  | { state: "ready"; content: unknown }
  | { state: "missing" }
  | { state: "unreadable"; reason: string }
  | { state: "invalid"; reason: string };

/** Reads a file in the format of `parse`, such as `Bun.TOML.parse`. */
export function readDataFile(
  path: string,
  parse: (text: string) => unknown,
): DataFile {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === "ENOENT") return { state: "missing" };
    return { state: "unreadable", reason: message };
  }
  try {
    return { state: "ready", content: parse(text) };
  } catch (error) {
    return { state: "invalid", reason: (error as Error).message };
  }
}
