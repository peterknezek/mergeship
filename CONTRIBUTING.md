# Contributing

Thank you for helping. mergeship is not released yet. It is under the [MIT license](LICENSE), and so is what you contribute. Please open an issue before you write a larger change.

Report security problems [privately](SECURITY.md), not in an issue.

## Set up

You need git and [Bun](https://bun.sh) 1.5 or newer. Some tests also need npm and pnpm. Without them, those tests are skipped on your computer.

```sh
bun install
bun src/cli.ts help
```

## Check your change

```sh
bun run check       # lint and format
bun run typecheck
bun run test:core   # the rules, with full coverage
bun run test        # everything
```

`bun run format` corrects the format. While you work, run a single file, such as `bun test test/cli/plan.test.ts`.

The tests never use the real GitHub or npm. They talk to a local server in `test/server/`. Never use your own tokens in a test.

To test a compiled binary, build it and run the same tests against it:

```sh
bun run build
MERGESHIP_BINARY=$(echo dist/default/mergeship-*) bun test --parallel=4 --timeout=20000 test/cli test/action
```

To debug the actions in a workflow without GitHub, run one with [act](https://github.com/nektos/act). It needs Docker. Use only this script, and never plain `act`, which would pass on your own GitHub login:

```sh
bun scripts/act.ts release   # or nothing, failed, heal, preview
```

It is no proof that something works on GitHub. See the [research](docs/research/running-github-actions-locally.md).

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/core` | The rules. No files, network, environment or clock |
| `src/adapters` | Git, GitHub, the registry, files and package managers |
| `src/commands` | The commands. They connect rules and adapters, and hold the exit codes and error messages |
| `src/cli` | Flags, help and output |
| `action` | The GitHub Actions. They install the binary and call the command line, and contain no rules |
| `examples` | The workflows for users. The README shows the release workflow, and a test runs both |
| `test` | The tests, through the command line or the core functions |

Read before a larger change:

- [Glossary](GLOSSARY.md). Use these words in code, messages and docs.
- [Implementation guide](doc/mergeship%20implementation%20guide.md). It has the rules and what mergeship does not want to do.
- [Decisions](docs/adr/) and [research](docs/research/).

## Rules

- Write a failing test first, then the change.
- Add no runtime dependencies.
- Treat text from commits, pull requests and files as untrusted. Never run it, and never print it unchecked.
- An error says what happened, what was changed, and what to do next.
- If you change a flag, an input, an output, a config key, an environment variable or an exit code, change the README and the guide too. `test/docs/docs.test.ts` compares them with the code.
- Change the rules for versions only with a reason. `test/fixtures/semantic-release/` records what semantic-release does, and every difference is listed in the [migration guide](docs/migrating-from-semantic-release.md).

## Pull requests

Write the title as a [Conventional Commit](https://www.conventionalcommits.org), such as `fix: handle an empty tag prefix`. It becomes the commit, and decides the next version of mergeship.
