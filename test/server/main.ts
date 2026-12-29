#!/usr/bin/env bun
/**
 * Starts the local server on its own:
 *
 *   bun test/server/main.ts --port 4010 --host 0.0.0.0 --state state.json
 *
 * A container needs `--host 0.0.0.0`, and reaches it on Docker Desktop at
 * http://host.docker.internal:4010. Point both GITHUB_API_URL and NPM_CONFIG_REGISTRY at it.
 * The state file holds a `State` of server.ts. The first line of output is the address; after
 * that, every write is one line of JSON.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { startServer } from "./server.ts";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "0" },
    host: { type: "string", default: "127.0.0.1" },
    state: { type: "string" },
    /** Ends when standard input closes, so that it cannot outlive the process that started it. */
    attached: { type: "boolean", default: false },
  },
});
const server = startServer({
  port: Number(values.port),
  host: values.host,
  state: values.state ? JSON.parse(readFileSync(values.state, "utf8")) : {},
  onWrite: (write) => console.log(JSON.stringify(write)),
});
console.log(server.url);

if (values.attached) {
  for await (const _ of Bun.stdin.stream());
  process.exit();
}
