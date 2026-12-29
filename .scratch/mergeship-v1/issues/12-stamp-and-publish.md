# 12: Stamp and publish

**What to build:** One command stamps the planned version and publishes it, and is safe to run again.

**Blocked by:** 09

**Status:** done

- [x] `stamp` changes only the version and `gitHead`, keeps formatting, and never commits
- [x] `publish` follows section 9 in order: already published, out of date, identity, stamp, publish, confirm
- [x] The package manager is detected, with a logged fallback to npm where 01 says it is needed
- [x] A rejected identity leaves no trace
- [x] Failure table rows 5 to 7 and 14 pass against the local server; nothing reaches the real registry

## Comments

For the maintainer:

- **Another registry is refused.** `plan` and `publish` read `.npmrc`, `bunfig.toml`, `pnpm-workspace.yaml` and `publishConfig` in the project, and end with exit 2 if one names another registry for the package than `NPM_CONFIG_REGISTRY` (default: npm). A project with a private registry must set that variable in every job. Settings outside the project (home folder, the `.npmrc` of `actions/setup-node`) are not read: the upload names its registry explicitly and wins over them.
- `plan.json` does not record the registry, so a plan job and a publish job with different `NPM_CONFIG_REGISTRY` are not noticed.
- **One upload only.** npm and pnpm send a failed upload three times by default. mergeship turns that off.
- After a failed upload mergeship looks once at the registry to say what is there, and still ends with exit 4, as row 7 describes. The re-run succeeds.
- A Bun project with trusted publishing or provenance is packed by Bun and published by npm. The scripts `prepublishOnly`, `publish` and `postpublish` do not run then, and a warning names them.
- Provenance is asked for only where it can work: a public repository, public access and `id-token: write`. Otherwise it is off and the log says why. With trusted publishing npm and pnpm decide themselves.
- `--version` takes no plan, so then nothing checks that the planned commit is checked out. The version is published from the commit that is.
- npm prints the ID token when provenance fails. mergeship masks it.

How it was tested:

- With the real npm 11.17.0 and 12.2.3, pnpm 10.34.10, 11.29.1 and 12.31.0, and Bun 1.5.0. pnpm 10 ignored the flag for the registry of a scope and followed a home folder to another registry, so CI runs pnpm 10 on macOS and pnpm 12 elsewhere. Without pnpm on a laptop its tests are skipped, in CI they fail.
- `test/cli/publish-isolation.test.ts` points each program at the real registry and shows that the request ends at a proxy on this machine. The suite also ran with all other outgoing connections blocked by macOS. Only four tests of the notes command fail there, because that sandbox does not allow `ps`.
- By hand: a version that never shows up ends publish after 60 seconds with exit 5 and one upload.
- Not run: the CI workflow, and with it anything on Windows, where npm and pnpm are `.cmd` files.

For the sandbox (15), which the local server cannot show:

- Trusted publishing beyond the token exchange: that npm accepts the token, and what it answers to a wrong workflow file.
- Provenance: the local tests stop where npm asks for the ID token for Sigstore.
- That the registry keeps `gitHead` from `bun publish`, and how long a new version takes to show up.
- A restricted package with trusted publishing: without a token mergeship cannot read it, so it may look unpublished.
