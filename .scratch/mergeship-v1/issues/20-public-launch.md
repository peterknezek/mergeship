# 20: Public launch

**What to build:** A new user can set up releases from the README in minutes.

**Blocked by:** 18, 19; launching needs 04 and 17

**Status:** needs-user: license

- [x] README with the quick start, a migration guide from semantic-release, `SECURITY.md` and `CONTRIBUTING.md`
- [x] Every documented flag, input and output exists, checked against the code
- [ ] License file added once 04 decides it

## Comments

`test/docs/docs.test.ts` compares commands, flags, inputs with their defaults, outputs, config keys, environment variables and exit codes in the README and in sections 12 to 14 of the guide with the code. It also checks the snippets and the links between the documents. The descriptions were checked by reading the code.

For the maintainer, before the launch:

- Replace `owner/mergeship` once 04 decides the path, remove the warnings at the top of the README and the migration guide, name the license, and shorten "What is not proven yet" by what 15 and 16 prove.
- Turn on private vulnerability reporting in the repository settings. `SECURITY.md` relies on it. It promises no response time, although section 15 of the guide wants one.
- Section 9 of the guide still says `publish: none`. The key is `registry = "none"` under `[publish]`.
- **The plan artifact is kept for 7 days.** A first release whose finalize fails and is not re-run by then needs its tag and GitHub release by hand. The README says so.
- **Trusted publishing needs npm 11.5.1.** By GitHub's lists of 2026-12-29, `ubuntu-latest` (26.04) has npm 11.21.3, but `ubuntu-24.04` has 10.9.9, where the quick start would fail. The README says how to update npm.

**Security checks of this repository** (guide, section 15). The files are there, and nothing has run on GitHub yet. In the settings, under "Advanced Security":

- Dependency graph: must be on, or the dependency review fails. Public repositories have it on.
- Dependabot alerts and security updates: turn on. The weekly version updates need only `.github/dependabot.yml` on `main`. It does not know `docker://` or the versions of Bun, npm and pnpm in the workflows, so these stay manual.
- Code scanning: leave the default setup off, because it refuses the results of `code-scanning.yml`.
- Then make `check`, `test`, `codeql` and `review` required checks of `main`, together with the pull request.

Code scanning and dependency review are free only for a public repository. A private one needs GitHub Code Security, so both workflows skip themselves until the repository is public. A skipped job counts as passed. Dependabot works in both. GitHub gives no alerts for actions that are pinned by commit SHA, and the dependency graph does not read `bun.lock`: the review sees the direct dependencies in `package.json`. The versions there are exact, and none is needed at run time.

Run by hand against the local server: the README's dry run, `VERSION=…` and `--pr-title`, and the migration guide's repeat of an old release. Not run: `git clone` of the future address, the `npx semantic-release` command, and the snippets for npm projects, private registries and projects without a registry.
