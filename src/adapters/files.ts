import {
  appendFileSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

/** Creates the folder of the file too. */
export function writeText(path: string, text: string): void {
  // On Windows, Bun cannot make a folder that is there already if its relative path starts with `..`.
  mkdirSync(resolve(dirname(path)), { recursive: true });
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
  const folder = createTempFolder();
  try {
    return await use(folder);
  } finally {
    removeFolder(folder);
  }
}

/** The start of a file, or undefined if there is no such file or it is a folder, pipe or device. */
export function readStart(
  path: string,
  maxBytes: number,
): Uint8Array | undefined {
  let file: number;
  try {
    // Without O_NONBLOCK, opening a pipe would wait for a writer. Windows does not have it.
    file = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch {
    return undefined;
  }
  try {
    if (!fstatSync(file).isFile()) return undefined;
    const content = new Uint8Array(maxBytes);
    let size = 0;
    while (size < maxBytes) {
      const read = readSync(file, content, size, maxBytes - size, null);
      if (read === 0) break;
      size += read;
    }
    return content.subarray(0, size);
  } finally {
    closeSync(file);
  }
}

/** Creates a folder that only the current user can open. */
export function createTempFolder(): string {
  return mkdtempSync(join(tmpdir(), "mergeship-"));
}

export function removeFolder(path: string): void {
  rmSync(path, { recursive: true, force: true });
}
