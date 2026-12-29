import { appendText } from "../adapters/files.ts";
import { outputLines } from "../core/outputs.ts";
import { printable } from "../core/text.ts";
import { ExitCode, MergeshipError } from "./errors.ts";
import type { Log } from "./log.ts";
import type { Platform } from "./platform.ts";

/**
 * Sets the outputs of the step in GitHub Actions, and does nothing elsewhere. A missing value
 * becomes an empty output. `state` tells what was changed before, in case this fails.
 */
export function setOutputs(
  { github: { outputFile } }: Platform,
  values: Record<string, string | undefined>,
  state: string,
): void {
  if (outputFile === undefined) return;
  try {
    appendText(outputFile, outputLines(values, crypto.randomUUID()));
  } catch (error) {
    // The next jobs depend on the outputs, so this cannot be only a warning.
    throw new MergeshipError({
      exitCode: ExitCode.usage,
      what: `The outputs cannot be written to GITHUB_OUTPUT: ${reason(error)}`,
      state,
      next: "Check GITHUB_OUTPUT. Outside GitHub Actions, remove it.",
    });
  }
}

/** Adds Markdown to the job summary in GitHub Actions, and does nothing elsewhere. */
export function addSummary(
  { github: { summaryFile } }: Platform,
  markdown: string,
  log: Log,
): void {
  if (summaryFile === undefined) return;
  try {
    appendText(summaryFile, markdown);
  } catch (error) {
    log.warn(`The job summary cannot be written: ${reason(error)}`);
  }
}

function reason(error: unknown): string {
  return printable((error as Error).message);
}
