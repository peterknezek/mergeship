#!/usr/bin/env bun
/**
 * Writes the steps of each composite action into a workflow, as dist/actions/<name>.yml, for
 * actionlint. It checks only workflows. From one that uses an action it also checks the metadata
 * of the action, but not its steps. In a workflow it checks their expressions and, with
 * shellcheck, their scripts. `inputs` means the same in both.
 *
 * It does not check the inputs of an action that is pinned by commit SHA.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

interface Action {
  inputs: Record<string, object>;
  outputs: Record<string, { value: string }>;
  runs: { steps: object[] };
}

const ROOT = resolve(import.meta.dir, "..");
const FOLDER = join(ROOT, "dist/actions");
const runner = { "runs-on": "ubuntu-latest" };

mkdirSync(FOLDER, { recursive: true });
for (const name of ["plan", "publish", "finalize"]) {
  const file = join(ROOT, "action", name, "action.yml");
  const { inputs, outputs, runs } = Bun.YAML.parse(
    readFileSync(file, "utf8"),
  ) as Action;
  const each = <T, R>(fields: Record<string, T>, change: (field: T) => R) =>
    Object.fromEntries(
      Object.entries(fields).map(([key, field]) => [key, change(field)]),
    );
  const workflow = {
    on: {
      workflow_call: { inputs: each(inputs, () => ({ type: "string" })) },
    },
    jobs: {
      metadata: { ...runner, steps: [{ uses: `./action/${name}` }] },
      steps: {
        ...runner,
        outputs: each(outputs, ({ value }) => value),
        steps: runs.steps,
      },
    },
  };
  // JSON is YAML too.
  const text = `${JSON.stringify(workflow, null, 2)}\n`;
  writeFileSync(join(FOLDER, `${name}.yml`), text);
}
