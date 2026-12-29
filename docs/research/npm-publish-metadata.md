# What npm records about a published version

Researched 2026-12-29 against npm 12.2.3, pnpm 12.31.0 and Bun 1.5.0. Nothing was published and no account was used.

Every claim carries one of these labels:

- **Observed**: seen in a public registry response, by anonymous GET.
- **Captured**: the real client published to a throwaway server on `127.0.0.1` with a dummy token, and the request body was recorded. This proves what the client sends, not what npm stores.
- **Source** or **Docs**: read in the tool's source at a fixed tag, or in its documentation.
- **Unproven**: only a real publish can show it. All of these are listed [at the end](#what-only-a-real-publish-can-prove).

## Short answer

- **Stamping `gitHead` into `package.json` works.** npm, pnpm and Bun all send the stamped value unchanged. For npm and pnpm the registry is seen returning `gitHead`. For Bun that last step is unproven: none of the Bun-published versions I checked has the field.
- **Without stamping, `gitHead` is unreliable.** Bun, and pnpm before 12.31.0, do not add it. So `mergeship stamp` is needed, not optional polish.
- **The provenance attestation is a usable fallback, but it answers a slightly different question.** It names the commit that triggered the workflow, not the commit that was checked out.
- **`bun publish` supports neither trusted publishing nor provenance.** Bun projects need `npm publish` for both.

## The rule

This is the one rule for tickets 08, 10, 11 and 12. It gives a version's **source commit**: a commit SHA, or *unknown*, or a failure.

1. Read the version's entry from the full registry document, and check with the dist-tags that the document has the [newest version](#caches). Never use the abbreviated one (`Accept: application/vnd.npm.install-v1+json`), which has no `gitHead`.
2. **`gitHead` is a full lowercase SHA** (40 or 64 hex characters): that is the source commit. Stop. Do not fetch the attestation, and do not compare the two.
3. **`gitHead` is missing, empty or malformed**, and `dist.attestations.provenance.predicateType` is `https://slsa.dev/provenance/v1`: read the [attestation](#reading-the-attestation). If it passes every check there, its `gitCommit` is the source commit.
4. **Anything else is unknown.** Never guess from the publish time, the version number or a tag.
5. **A failed request is not "unknown".** After retries, a network error, a 5xx, a 429, or a 404 for an attestation that the version's entry announces, stops the command. Treating it as unknown would make plan silently count from an older release.

When the two disagree, `gitHead` wins. Disagreement is normal, not a sign of tampering ([example](#why-githead-wins)).

### What each command does with it

| Command | Source commit is the expected commit | It is another commit | It is unknown |
| --- | --- | --- | --- |
| Plan, finding the last release (08) | An ancestor of the planned SHA, or that SHA: the version counts | Not an ancestor, or not in the clone: does not count | Does not count from the registry; a release tag for it still counts. Warn, naming the version, if it is higher than the last release found |
| Finalize, confirming (10) | Equals `plan.sha`: continue | Error, write nothing | Retry like a version that is not visible yet, then error, write nothing |
| Plan, listing what to heal (11) | Equals the tagged commit, or an ancestor of the planned SHA if there is no tag: heal | Leave out and warn | Leave out and warn |
| Publish, "already published?" (12) | Equals the current commit: exit 0 | Error, change nothing | Error, change nothing. Say that the commit is missing, not that it differs |

An unknown version can never be overwritten or undercut: the existing "version is free" and "not out of date" checks stop the run if the planned version is not higher. But if the planned version is higher, the run continues from an older release, so its commit range may repeat commits that the unknown version already shipped, and the bump may be too large. That is why the warning must name the version. The fix is to add a release tag for it by hand.

### Keeping it cheap

- Plan needs one request for the full document and one for the dist-tags. Walk the stable versions from high to low, and stop at the first one that counts or at the highest release tag. Healing needs the versions above the highest finalized release. Attestations are fetched only for versions in that walk that have no `gitHead`.
- To check one version (publish, finalize), use `GET <registry>/<name>/<version>`. It is smaller, and often newer than the full document, but it can come from a cache too ([Caches](#caches)).
- Never ask for an attestation the version's entry does not announce. The 404 is itself cached. **Observed**: `max-age=31557600` (a year) for `npm@12.2.3`, which has none, and up to `max-age=300` for a version that does not exist.

### Caches

The full document can be up to 5 minutes old, longer than the 60 seconds the publish step waits. A plan that misses a version counts from the wrong release, and a publish that misses a higher one moves `latest` back. So something must say that the document is old.

**Observed** on 2026-12-29 and 2026-12-30, by anonymous GET:

| Address | `cf-cache-status` |
| --- | --- |
| `/<name>` | At times `HIT`. `/hono` had `age: 196`, `/react` had `age: 87`, both `max-age=300` |
| `/<name>/latest` | At times `HIT`. `/hono/latest` had `age: 273`, `max-age=300` |
| `/<name>/<version>` | At times `HIT`, and at times `DYNAMIC` |
| `/-/package/<name>/dist-tags` | `DYNAMIC` in all of 13 requests, and in 3 more a day later |

A request header `Cache-Control: no-cache` does not help. npm documents none of this, so it can change.

So after the full document, mergeship reads the dist-tags. If `latest` is a stable version that the document lacks, it fetches the entry of that version and adds it. This happens wherever the list of versions is used: the last release, healing, preflight, and the out-of-date check of publish. It also happens if there is no document, because the first version of a package can be missing in the same way.

- **The entry cannot be read yet.** The command stops with exit code 4. The version is there, and going on would mean to plan without it.
- **The registry has no dist-tags endpoint.** Any final answer but 200 (a 4xx or a 501) means that. mergeship then uses the document alone, as before, and says so in the log. Other private registries keep working, with the risk that their own caches bring.
- **An outage or a rate limit** stops the command, like for the document.

What this still cannot see, for up to 5 minutes:

- A version that was published under another dist-tag than `latest`.
- A version below `latest`, such as a backport, or one that was followed by another publish. Only the newest `latest` is added. This matters only if two versions were published within minutes: healing then misses the lower one in this run.
- A version whose `latest` was moved to another version by hand.
- A new version in a cached answer for `/<name>/<version>`, when publish or finalize confirms it. They wait, then stop without writing, and a later run succeeds.

## Does a stamped `gitHead` reach the registry?

### What the clients send

**Captured.** Each client published a package from a git repository, once without `gitHead` and once with a stamped value that deliberately differed from `HEAD`.

| Client | Not stamped | Stamped |
| --- | --- | --- |
| npm 11.17.0, 12.2.3 | `HEAD` | Stamped value |
| npm 12.2.3, given a tarball | Missing | Stamped value |
| pnpm 10.34.10 (runs npm 11.17.0) | Missing | Stamped value |
| pnpm 11.29.1 | Missing | Stamped value |
| pnpm 12.31.0 | `HEAD` | Stamped value |
| Bun 1.5.0 | Missing | Stamped value |

A stamped value was also in the `package.json` inside every tarball. An automatic one never was.

The source agrees:

- **npm** reads the manifest with `prepare()` ([publish.js](https://github.com/npm/cli/blob/v12.2.3/lib/commands/publish.js#L300-L311)), which fills in `gitHead` from `.git/HEAD` only `if (… && !data.gitHead)` ([normalize.js](https://github.com/npm/cli/blob/v12.2.3/node_modules/@npmcli/package-json/lib/normalize.js#L492-L540)).
- **pnpm** adds it since 12.31.0 (2026-12-25), only when absent or empty ([packed.rs](https://github.com/pnpm/pnpm/blob/v12.31.0/pnpm/crates/cli/src/cli_args/publish/packed.rs#L169-L183)). The code is not there in [12.30.1](https://github.com/pnpm/pnpm/blob/v12.30.1/pnpm/crates/cli/src/cli_args/publish/packed.rs). pnpm 10 packs a tarball and runs `npm publish` on it ([publish.ts](https://github.com/pnpm/pnpm/blob/v10.34.0/releasing/plugin-commands-publishing/src/publish.ts)), which is why npm's automatic value is lost.
- **Bun** has no mention of `gitHead` in its publish or pack command. It sends the whole parsed `package.json` as the version entry, plus its own fields ([`normalized_package`](https://github.com/oven-sh/bun/blob/bun-v1.5.0/src/runtime/cli/publish_command.rs#L1093-L1192)), so a stamped value passes through.

### What the registry returns

**Observed**, from `https://registry.npmjs.org/<name>/<version>`:

| Client | Version | `gitHead` | Shows |
| --- | --- | --- | --- |
| npm 12.2.3 | [`semantic-release@26.0.3`](https://registry.npmjs.org/semantic-release/26.0.3) | `af79483f…` | Stored and returned |
| npm 11.17.0 | [`hono@5.0.6`](https://registry.npmjs.org/hono/5.0.6) | `e0073a74…` | Stored and returned |
| pnpm 12.29.0 | [`element-plus@2.14.10`](https://registry.npmjs.org/element-plus/2.14.10) | `e81168f1…` | **A stamped value is stored and returned** |
| pnpm 12.31.0 | [`@intlify/unplugin-vue-i18n@11.3.0`](https://registry.npmjs.org/@intlify%2funplugin-vue-i18n/11.3.0) | `e0c0473c…` | pnpm's automatic value is stored and returned |
| pnpm | [`vite@8.4.6`](https://registry.npmjs.org/vite/8.4.6), [`vue@3.5.48`](https://registry.npmjs.org/vue/3.5.48), [`pnpm@12.31.0`](https://registry.npmjs.org/pnpm/12.31.0) | Missing | Current, popular packages lack it |
| npm 11.21.3 | [`ai@6.0.355`](https://registry.npmjs.org/ai/6.0.355) | Missing | npm does not guarantee it either |
| Bun | [`elysia@2.0.0-rc.13`](https://registry.npmjs.org/elysia/2.0.0-rc.13) | Missing | Bun does not add it |

The registry does not name pnpm as the client. The pnpm versions in rows 3 and 4 come from the `packageManager` field of the repository at that commit.

`element-plus` is the closest match to what mergeship plans to do. Its release script writes `version` and `gitHead` into `package.json` ([update-version.ts](https://github.com/element-plus/element-plus/blob/e81168f14443995ef5650c3163d7ccc4c7d686e3/scripts/update-version.ts)) and then runs `pnpm publish --no-git-checks` ([publish.sh](https://github.com/element-plus/element-plus/blob/e81168f14443995ef5650c3163d7ccc4c7d686e3/scripts/publish.sh)). pnpm 12.29.0 adds no `gitHead` itself, and the published tarball contains the value, so it can only have come from the stamp.

**The gap for Bun.** I looked at 8,726 versions, from 350 packages, that carry Bun's fingerprint (`_npmVersion` fixed at `10.8.3`, plus `_integrity` and `shasum`). None has `gitHead`. That fits Bun not adding it and nobody stamping it, but it is not proof that it is kept. The registry does edit entries: Bun also sends a top-level `integrity` ([source](https://github.com/oven-sh/bun/blob/bun-v1.5.0/src/runtime/cli/publish_command.rs#L1137)), and `elysia@2.0.0-rc.13` comes back without it. I expect `gitHead` to survive, because the registry returns it for the other clients and Bun sends it in the same place.

If the sandbox publish shows otherwise, publish Bun projects through npm. The [recommended setup](#trusted-publishing-and-provenance) already does that.

## Reading the attestation

**Observed.** No login is needed:

```
GET <registry>/-/npm/v1/attestations/<name>@<version>
```

Write a scoped name as `@scope%2fname`. Build the URL from the configured registry; do not follow `dist.attestations.url`.

The response has an `attestations` list. Take the entry whose `predicateType` is `https://slsa.dev/provenance/v1`; the other one is npm's own publish attestation and names no commit. Base64-decode `bundle.dsseEnvelope.payload` and parse it as JSON. The commit is at:

```
predicate.buildDefinition.resolvedDependencies[0].digest.gitCommit
```

Accept it only if all of these hold:

- There is exactly one such entry, with exactly one subject and one resolved dependency.
- The subject's `digest.sha512` (hex) equals the version's `dist.integrity` (base64 after `sha512-`). For `hono@5.0.6` they match.
- The dependency's `uri` is `git+<server>/<owner>/<repo>@<ref>` for this repository, compared without regard to case.
- `gitCommit` is a full lowercase SHA.

If any of them fails, the source commit is unknown.

This reads the statement; it does not verify the signature. mergeship then trusts the registry over HTTPS, exactly as it does for `gitHead`. `npm audit signatures` does the full verification ([docs](https://docs.npmjs.com/generating-provenance-statements)).

GitLab builds made by npm use the older `https://slsa.dev/provenance/v0.2` format ([source](https://github.com/npm/cli/blob/v12.2.3/workspaces/libnpmpublish/lib/provenance.js)). mergeship runs on GitHub, so those count as unknown.

### Why `gitHead` wins

npm and pnpm both fill `gitCommit` from the `GITHUB_SHA` variable ([npm](https://github.com/npm/cli/blob/v12.2.3/workspaces/libnpmpublish/lib/provenance.js#L48-L55), [pnpm](https://github.com/pnpm/pnpm/blob/v12.31.0/pnpm/crates/publish/src/provenance_gen.rs#L206-L209)). GitHub sets that from the event that started the workflow, whatever the job checks out. For `push` it is the pushed tip. For `schedule` and `workflow_run` it is the last commit on the default branch ([docs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)).

**Observed** in [`lerna@10.1.3`](https://registry.npmjs.org/lerna/10.1.3): `gitHead` is `682e7b7c…`, the attestation says `1affc652…`. The first is the release commit made during the run; the second is [its parent](https://github.com/lerna/lerna/commit/682e7b7ca862c692d7af86a2a0b594329a9eb5bc). Both are honest, and only `gitHead` names what was published.

### When there is no attestation

- The source repository is private, even if the package is public ([docs](https://docs.npmjs.com/trusted-publishers#automatic-provenance-generation)).
- The package was published by Bun, from a laptop, or from a self-hosted runner.
- Provenance was not requested, or was turned off.

So the fallback can never replace stamping.

## Trusted publishing and provenance

| | Trusted publishing (OIDC) | Provenance |
| --- | --- | --- |
| **npm** | Yes, from **11.5.1** with Node 22.14.0 or newer ([docs](https://docs.npmjs.com/trusted-publishers)). The code arrived in 11.5.0; 11.5.1 fixed its provenance default ([changelog](https://github.com/npm/cli/blob/v11.5.1/CHANGELOG.md)) | Yes, from **9.5.0** ([docs](https://docs.npmjs.com/generating-provenance-statements)) |
| **pnpm** | Yes, built in from **11.0.0** ([source](https://github.com/pnpm/pnpm/tree/v11.0.0/releasing/commands/src/publish/oidc)). pnpm 10 runs the `npm` on the `PATH`, so it depends on that being 11.5.1 or newer | Yes, `--provenance` from **8.4.0** ([changelog](https://github.com/pnpm/pnpm/blob/v10.34.0/pnpm/CHANGELOG.md)); built in from 11.0.0 |
| **Bun** | **No**, as of 1.5.0. There is no OIDC code in its CLI or install source | **No**, as of 1.5.0. Asking for it is an error, by flag, `publishConfig`, environment or `.npmrc` ([docs](https://github.com/oven-sh/bun/blob/bun-v1.5.0/docs/pm/cli/publish.mdx)) |

**Observed** in use: `semantic-release@26.0.3` (npm) and `@intlify/unplugin-vue-i18n@11.3.0` (pnpm) both have `_npmUser.trustedPublisher` and a provenance attestation.

### Which command the publish step should run (ticket 12)

- **npm 11.5.1 or newer, pnpm 11 or newer:** use it directly.
- **pnpm 10 or older:** use it only if the `npm` on the `PATH` is 11.5.1 or newer. Otherwise stop with an error that says so.
- **Bun, with trusted publishing or provenance:** run `bun pm pack`, then `npm publish <tarball>`, and log it. Do not run `npm publish` in the project folder. **Captured**: that sent `"ws-b": "workspace:*"` as a dependency, which nobody can install; the tarball sent `"ws-b": "3.2.1"`. Both kept the stamped `gitHead`.
- **Bun, with a token and provenance off:** `bun publish` works.

Three traps:

- **pnpm refuses a stamped working copy.** **Captured**: pnpm 12.31.0 fails with "Unclean working tree", even with `CI=true`. Pass `--no-git-checks`.
- **Do not pass `--provenance` without thinking.** With trusted publishing, npm and pnpm turn it on by themselves when both the repository and the package are public. For a private repository it is not supported at all. For a new package with a token, npm also needs `--access public` ([source](https://github.com/npm/cli/blob/v12.2.3/workspaces/libnpmpublish/lib/publish.js#L221-L244)). A default of "on" should mean "on where it is supported".
- **`repository.url` must match the GitHub repository**, or the publish is rejected ([docs](https://docs.npmjs.com/trusted-publishers)).

## What only a real publish can prove

For the sandbox (ticket 15):

1. The registry keeps a stamped `gitHead` sent by `bun publish`. This is the only gap in the main question.
2. The whole path at once: stamp, `bun pm pack`, `npm publish <tarball>` with trusted publishing, and then both `gitHead` and the attestation name the planned SHA.
3. How long after a publish `GET /<name>/<version>` shows the version, and whether the attestation appears at the same moment. The 60-second wait is a guess until then.
4. What the registry answers when provenance is requested from a private repository, or `repository.url` does not match.
5. Whether npm keeps doing this. I found no npm documentation that promises `gitHead` is stored. It is long-standing behaviour, not a contract, which is why the fallback and the "unknown" case exist.

Other registries (GitHub Packages, Verdaccio, Artifactory) were not checked.
