# 08: Plan against the registry

**What to build:** Plan finds releases that were published but never tagged, and stops early on predictable problems.

**Blocked by:** 01, 07

**Status:** done

- [x] A local server stands in for GitHub and npm, records every write, can fail in every way the guide's section 17 lists, and can be started on its own and reached from a container
- [x] The last release is the highest of release tags and stable registry versions built from this history; nothing is read from the registry when publishing is disabled
- [x] Every preflight row in section 7 is covered, with its message and exit code
- [x] An out-of-date plan is refused
- [x] Registry and GitHub addresses come from `NPM_CONFIG_REGISTRY` and `GITHUB_API_URL`
- [x] Tests never reach the real network

## Comments

- The local server is `test/server/server.ts`; its header shows how to set state, inject failures and read writes. `test/server/main.ts` starts it alone. A container using the `oven/bun` image reached it at `host.docker.internal`. An endpoint it does not know answers 501, so add routes as needed: branch comparison (10) and the OIDC token exchange (12) are missing.
- `mergeship()` in the CLI tests blocks its process, so it always talks to an empty server in another process. A test with its own server uses `mergeshipAt`. All other addresses go to a proxy that does not exist.
- The branch check and the concurrency warning are skipped with `--dry-run`. Without it, plan runs all checks and then refuses, because plan files are ticket 09. The guide skips only the branch check; the warning is skipped too, because the guide's preview workflow has no concurrency group.
- Without `branch`, the release branch is the default branch from the GitHub API if `GITHUB_REPOSITORY` is set, otherwise the one git knows for `origin`.
- As in section 7, preflight runs only when there is something to release. A missing name or `private: true` is refused earlier, because the registry cannot be read without the name.
- Provenance is read only if `GITHUB_REPOSITORY` is set. On a laptop, a version without `gitHead` is therefore of unknown origin, and plan warns.
- `package.json` is read from the repository root only. A registry address or token in `.npmrc` or `publishConfig` is not used.
- With a token but no permission (403), the message is the same as for an expired token.
