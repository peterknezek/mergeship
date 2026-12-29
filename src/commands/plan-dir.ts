import { join } from "node:path";
import { readDataFile } from "../adapters/data-file.ts";
import { readText, removeFile, writeText } from "../adapters/files.ts";
import { readPlan } from "../core/plan.ts";
import type { Plan } from "../core/schema.ts";
import { printable } from "../core/text.ts";
import { ExitCode, MergeshipError } from "./errors.ts";

/** The files that carry a plan from one job to the next. */
export function openPlanDir(folder: string) {
  const planFile = join(folder, "plan.json");
  const notesFile = join(folder, "notes.md");
  const unusable = (what: string, next: string, state?: string) =>
    new MergeshipError({
      exitCode: ExitCode.usage,
      what,
      ...(state !== undefined && { state }),
      next,
    });

  return {
    planFile,
    notesFile,

    /** Replaces an earlier plan. `notes` are the final ones. */
    write(plan: Plan, notes: string): void {
      try {
        // Goes first and comes back last, so a plan never stands next to the notes of another.
        removeFile(planFile);
        writeText(notesFile, notes);
        writeText(planFile, `${JSON.stringify(plan, null, 2)}\n`);
      } catch (error) {
        throw unusable(
          `The plan cannot be written to ${printable(folder)}: ${reason(error)}`,
          "Name a folder that can be written with --plan-dir.",
          "Nothing outside that folder was changed.",
        );
      }
    },

    /** Refuses a plan that this version of mergeship cannot read. */
    readPlan(): Plan {
      const refuse = (what: string) =>
        unusable(
          `${printable(planFile)} ${what}.`,
          "Run `mergeship plan` again, with the same version of mergeship in every job.",
        );
      const file = readDataFile(planFile, JSON.parse);
      switch (file.state) {
        case "missing":
          throw unusable(
            `There is no plan in ${printable(folder)}.`,
            "Run `mergeship plan` first, or name the folder of the plan with --plan-dir.",
          );
        case "unreadable":
          throw refuse(`cannot be read: ${printable(file.reason)}`);
        case "invalid":
          throw refuse(`is not valid JSON: ${printable(file.reason)}`);
        case "ready": {
          const read = readPlan(file.content);
          if ("problem" in read) throw refuse(read.problem);
          return read.plan;
        }
      }
    },

    readNotes(): string {
      try {
        return readText(notesFile);
      } catch (error) {
        throw unusable(
          `The notes of the plan cannot be read: ${reason(error)}`,
          "Pass on the whole folder that `mergeship plan` wrote, or name it with --plan-dir.",
        );
      }
    },
  };
}

function reason(error: unknown): string {
  return printable((error as Error).message);
}
