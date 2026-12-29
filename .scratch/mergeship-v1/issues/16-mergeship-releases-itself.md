# 16: mergeship releases itself

**What to build:** mergeship is released by the workflow it recommends.

**Blocked by:** 14; going live needs 15

**Status:** needs-user: license, accounts and the first live release

- [ ] The release workflow plans, builds and tests every binary, publishes, finalizes and uploads assets with attestations
- [x] It bootstraps from source, and can only be started by hand until the maintainer enables it
- [x] The moving major tag is updated by its own small workflow
- [ ] The npm package holds one bundled file, the license and the README
- [ ] Live: two real releases with no manual step (needs the maintainer)

## Comments

**Two boxes besides the live one are open:**

- The release workflow has not run on GitHub. Locally, `test/release` runs its plan, attest (without the attest action), publish, finalize, assets, healed and major tag jobs against the local server, with the real npm and `gh`, and then the installer accepts the result. The build and package jobs were tried only by hand on `darwin-arm64`.
- The npm package cannot be made yet, because there is no license. `bun run pack` names what is missing. With stand-ins for README and license it holds exactly those two, `dist/mergeship.js` and `package.json`.

### Enabling it, in this order

Merging releases nothing: `release.yml` starts only by hand, and plan refuses while `package.json` has `"private": true`.

1. Decide name, repository and license (04). If the repository moves, change `repository.url` in `package.json`: npm refuses provenance for another address. The repository must be public, or there are no attestations.
2. Add `LICENSE` and the field `license` in `package.json`, and the README (20). Then `bun run pack` succeeds.
3. On npm, register the name with a version below 1.0.0, because only a package that exists can have a trusted publisher. Add this repository and `release.yml` as the publisher. npm does not look at the branch, so somebody with write access could publish with a changed copy of the file. To prevent that, create an environment limited to `main`, name it at npm, and add it to the publish job.
4. Protect the tags. `GITHUB_TOKEN` must be able to create `v*` and to move `v1`, or finalize and `major-tag.yml` need the token of a GitHub App on the bypass list (guide, section 20). Leave immutable releases off, because the binaries are uploaded after finalize.
5. Finish the sandbox (15).
6. Remove `"private": true` and merge. This is the switch: from now on a start by hand releases.
7. Start "Release" on `main`. The first version is 1.0.0. Do it a second time after the next releasable merge.
8. To release on every merge, add `push: { branches: [main] }` to `release.yml`. Plan, publish and finalize can then change to the actions. The artifact has the same name, but the plan action keeps it for 7 days and not 30.

### When a job fails

"Re-run failed jobs" in the same run completes every case, for up to 30 days. The files are built and attested before the publish, so they are there.

| Failed | State | Re-run |
| --- | --- | --- |
| plan, build, package, attest | Nothing | Starts there again |
| publish | Perhaps on npm | Sees the version and succeeds |
| finalize | On npm, perhaps tagged | Creates what is missing |
| assets | Release without `checksums.txt`, which goes last | Uploads all files again. A release that has it is never changed |
| major tag | `v1` is on the release before | Moves it. `Major tag` can also be started by hand |

**Healed releases:** the installer wants binaries attested by a run for the commit of the release, so a later run cannot make them. That run fails in the job `healed` and names the tag and the commit. "Re-run failed jobs" in the run of that commit uploads the files, then `healed` passes. `v1` never moves back or to a release without binaries. After 30 days, or after "Re-run all jobs", the release stays without binaries, and the next release replaces it. The check looks only at what the run itself healed.

### Decisions

- **A job of its own attests**, not each build job. Section 16 of the guide says so too. So no job that runs project code, except publish, can get an ID token, and npm trusts every ID token of this workflow file. The installer accepts it the same.
- **No job installs the dev dependencies.** Building and testing need only Bun. Type check and lint are left to CI.
- **Finalize runs our source with write access** until the workflow uses the actions. It installs nothing. The upload is a separate job without a checkout.
- **`major-tag.yml` is called by the release workflow**, because GitHub starts no workflow for a release that `GITHUB_TOKEN` made. It looks up the highest release that has binaries, and leaves older major tags alone.
- The input `build` switches a release to the fallback binaries.

### Known limit

`bunx mergeship` runs in Bun, which reads `.env` and `bunfig.toml` of the project before mergeship starts, so a `preload` there runs. The binaries ignore both. The two isolation tests are skipped for the bundle. The README and `SECURITY.md` say so.
