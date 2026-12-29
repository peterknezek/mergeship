import { readFileSync } from "node:fs";

export type ConfigFile =
  | { state: "ready"; content: object }
  | { state: "missing" }
  | { state: "unreadable"; reason: string }
  | { state: "invalid"; reason: string };

export function readConfigFile(path: string): ConfigFile {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === "ENOENT") return { state: "missing" };
    return { state: "unreadable", reason: message };
  }
  try {
    return { state: "ready", content: Bun.TOML.parse(text) };
  } catch (error) {
    return { state: "invalid", reason: (error as Error).message };
  }
}
