import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

/** Creates the folder of the file too. */
export function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

export function appendText(path: string, text: string): void {
  appendFileSync(path, text);
}

export function readText(path: string): string {
  return readFileSync(path, "utf8");
}

/** Does nothing if there is no such file. */
export function removeFile(path: string): void {
  rmSync(path, { force: true });
}
