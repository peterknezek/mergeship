import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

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

export function fileExists(path: string): boolean {
  return existsSync(path);
}

/** Runs `use` with a new empty folder, and removes the folder afterwards. */
export async function withTempFolder<T>(
  use: (folder: string) => Promise<T>,
): Promise<T> {
  const folder = mkdtempSync(join(tmpdir(), "mergeship-"));
  try {
    return await use(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
