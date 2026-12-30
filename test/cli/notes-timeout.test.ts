import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isGone, projectWithNotes } from "./notes-helpers.ts";

/** Starts a child that starts another in a session of its own. Both write down their number. */
const START_TREE = `
  const forever = "setInterval(() => {}, 1000);";
  const report = 'require("node:fs").writeFileSync(' + JSON.stringify(import.meta.dir) + ' + "/" + process.pid + ".pid", "");';
  const grandchild = report + forever;
  const child = report + 'require("node:child_process").spawn(process.execPath, ["-e", ' + JSON.stringify(grandchild) + '], { detached: true, stdio: "inherit" });' + forever;
  spawn(process.execPath, ["-e", child], { stdio: "inherit" });
  const started = () => require("node:fs").readdirSync(import.meta.dir).filter((name) => name.endsWith(".pid"));
  while (started().length < 2) await Bun.sleep(10);
`;

const pidsIn = (folder: string) =>
  readdirSync(folder)
    .filter((name) => name.endsWith(".pid"))
    .map((name) => Number.parseInt(name, 10));

test("a command that takes too long is killed with everything it started", async () => {
  const project = projectWithNotes(
    `writeFileSync(output, "late"); ${START_TREE} await Bun.sleep(60_000);`,
  );
  const started = performance.now();
  const result = project.run(["--notes-timeout", "3s"]);
  expect(performance.now() - started).toBeLessThan(10_000);
  expect(result).toMatchObject({ exitCode: 0, stdout: "1.3.0\n" });
  expect(result.stderr).toContain("took longer than 3 seconds");
  expect(project.notes()).toBe(project.plan().default_notes);
  const pids = pidsIn(project.folder);
  expect(pids).toHaveLength(2);
  for (const pid of pids) expect(await isGone(pid)).toBe(true);
});

test("what a command leaves in the background is killed and not waited for", async () => {
  const project = projectWithNotes(`
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
    writeFileSync(import.meta.dir + "/" + child.pid + ".pid", "");
    child.unref();
    writeFileSync(output, "a");
    process.exit(0);`);
  const started = performance.now();
  expect(project.run().exitCode).toBe(0);
  expect(performance.now() - started).toBeLessThan(10_000);
  expect(project.notes()).toBe("a\n");
  for (const pid of pidsIn(project.folder))
    expect(await isGone(pid)).toBe(true);
});

test("endless output on one line does not fill the memory", () => {
  const project = projectWithNotes(`
    const block = "x".repeat(1_000_000);
    const end = Date.now() + 1000;
    while (Date.now() < end) if (!process.stdout.write(block)) await new Promise((next) => process.stdout.once("drain", next));
    writeFileSync(output, "a");`);
  const result = project.run();
  expect(project.notes()).toBe("a\n");
  expect(result.stderr.length).toBeLessThan(10_000);
});

// Windows has no signals: there a stopped program ends at once, and cannot clean up.
test.skipIf(process.platform === "win32")(
  "when mergeship is stopped, the command is too",
  async () => {
    const project = projectWithNotes(
      `${START_TREE} writeFileSync(import.meta.dir + "/ready", input); await Bun.sleep(60_000);`,
    );
    const running = project.start();
    while (!existsSync(join(project.folder, "ready"))) await Bun.sleep(20);
    running.kill("SIGTERM");
    await running.exited;
    expect(running.signalCode).toBe("SIGTERM");
    const input = readFileSync(join(project.folder, "ready"), "utf8");
    expect(existsSync(dirname(input))).toBe(false);
    const pids = pidsIn(project.folder);
    expect(pids).toHaveLength(2);
    for (const pid of pids) expect(await isGone(pid)).toBe(true);
    expect(() =>
      readFileSync(join(project.path, ".mergeship/plan.json")),
    ).toThrow();
  },
);
