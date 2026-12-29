# Migrating from semantic-release

This guide moves a project with one npm package from semantic-release to mergeship.

> [!WARNING]
> mergeship is not released yet, so you cannot switch today. You can already [check the next version](#1-check-the-next-version) on your computer, which changes nothing. `owner/mergeship` stands for the future repository.

## Can you switch?

Stay with semantic-release if you need one of these. mergeship does not have them:

- Pre-release channels such as `next` or `beta`, or maintenance branches
- Several packages in one repository
- Your own rules for which commit gives which version
- A `CHANGELOG.md` or a version that is committed to the repository
- Files attached to the GitHub release, or comments on released issues and pull requests

Your release tags must be a fixed text followed by the version, such as `v1.2.3`.

## What is different

Most projects get the same versions as before. The differences are intended.

### How a release works

| Topic | semantic-release | mergeship |
| --- | --- | --- |
| Order | Creates the tag, then publishes | Publishes, then creates the tag |
| Last release | The highest matching tag | The highest version from this history, by its tag or on npm |
| After a failed publish | The tag is there, but the package is not | No tag. Run the job again |
| Build | Can run inside the release, through plugins | Your own job |
| Release notes | Plugin settings | Any command that writes a file |
| Changelog file and release commit | Through plugins | None |
| Settings | Needed for anything but the defaults | Optional |
| Runs on | Node.js | A binary of its own, or Bun |

### Which version comes next

This table compares the default rules of semantic-release 26.0.3 with mergeship. If you use another preset or your own rules, you can see more differences. For example, the preset `conventionalcommits` knows `!`.

| Commit | semantic-release | mergeship |
| --- | --- | --- |
| `!` before the colon, such as `feat!: …` | Not recognised. The commit gives no release | Breaking: a major version |
| A line that starts with `BREAKING-CHANGE:`, with a hyphen | Not recognised | Breaking: a major version |
| `breaking change:` in lowercase, or as a `* ` bullet | Breaking | **Ignored.** Write it in capitals at the start of a line |
| `BREAKING CHANGE:` in a commit that is not a Conventional Commit, such as a merge commit | Breaking | **Ignored** with the commit |
| `[skip release]` on a breaking change | Skipped | Ignored, with a warning: a major version |
| `[skip release]` below the first line | Skipped | Ignored. Only the first line counts |
| `[skip release]` on the revert of an unreleased commit | The reverted commit still counts | The two cancel each other out |
| Revert without `This reverts commit <sha>.`, such as from GitHub's revert button | Ignored. An unreleased commit still counts | Found by its first line, with or without the number of the pull request. The two cancel each other out, or a released commit gives a patch |
| Revert with that line, and with a pull request number added by GitHub | The reverted commit still counts | The two cancel each other out |
| `Reapply "…"`, which newer git writes to revert a revert | Not recognised | A revert like any other: the first commit counts again |
| Revert with a scope, such as `revert(api): …` | Ignored | A revert like any other |
| `FEAT:` and `FIX:` in capitals | Minor and patch | **Ignored.** Types are lowercase |
| Empty scope, or a scope with parentheses | Accepted | **Ignored** |

The bold rows can hide a change that semantic-release would have released. mergeship lists commits it ignores for their form as a warning in the log and in the job summary. It does not warn about a breaking change in lowercase or in a bullet.

Every row comes from a real run of semantic-release. The commits and results are in [`test/fixtures/semantic-release/`](../test/fixtures/semantic-release/README.md).

## Switch

### 1. Check the next version

Do this before you change anything. Get mergeship as in [Try it on your computer](../README.md#try-it-on-your-computer). In your project, check out the release branch and get all tags:

```sh
git switch main
git pull
git fetch --tags
```

Ask semantic-release in your project. It needs the same tokens as in CI:

```sh
npx semantic-release --dry-run --no-ci
```

Ask mergeship in its own folder:

```sh
bun src/cli.ts plan --dry-run --cwd ../your-project
```

Compare the last release and the next version. If they differ, look for the commit in the table above. If the last release differs, see [Existing projects](../README.md#existing-projects).

If there is nothing to release now, repeat an old release instead. In a copy of your project, go back to a release tag and remove it. Here it is `v1.3.0`:

```sh
git clone ../your-project ../check
git -C ../check checkout --detach v1.3.0
git -C ../check tag -d v1.3.0
printf '[publish]\nregistry = "none"\n' > ../check/mergeship.toml
bun src/cli.ts plan --dry-run --cwd ../check
```

mergeship must plan `1.3.0` again. The setting `none` makes it look only at the tags, because npm still has the version. Delete the folder `check` afterwards.

If semantic-release commits a changelog in your project, the tag is on that commit. This does not matter, because such a commit gives no release.

### 2. Move your settings

| semantic-release | mergeship |
| --- | --- |
| `branches` with one branch | `branch`. Not needed for the default branch |
| `tagFormat: "v${version}"` | Nothing. `v` is the default |
| `tagFormat: "app-${version}"` | `tag_prefix = "app-"` |
| `@semantic-release/commit-analyzer` | Built in, without settings |
| `@semantic-release/release-notes-generator` | Built in. Change the headings with `notes.groups`, or everything with `notes.command` |
| `@semantic-release/npm` | The publish action |
| `@semantic-release/npm` with `npmPublish: false` | `registry = "none"` under `[publish]`. See [Without a registry](../README.md#without-a-registry) |
| `@semantic-release/github` | The finalize action |
| `@semantic-release/exec` | Steps in your workflow |
| `@semantic-release/git`, `@semantic-release/changelog` | Nothing. The notes are on the GitHub release |

Most projects need no `mergeship.toml`. The keys are in the [README](../README.md#configuration). If you use a private registry, read [Private registries](../README.md#private-registries).

### 3. Look at old tags

If an old tag has a GitHub release and newer tags do not, mergeship creates the missing GitHub releases in its first run. [Existing projects](../README.md#existing-projects) says how to see and avoid this. If `@semantic-release/github` was always on, there is nothing to do.

### 4. Switch the workflow

Do all of this in one pull request, with a title such as `ci: release with mergeship`, which gives no release:

1. Replace the release workflow with the one from the [quick start](../README.md#quick-start). Two release tools must not run at the same time.
2. Remove `semantic-release` and its plugins from `package.json`, and its settings (`.releaserc`, `release.config.js` or `release` in `package.json`).
3. Leave `version` in `package.json` as it is. mergeship ignores it.

Before you merge, check the following:

- **npm.** A trusted publisher belongs to one workflow file. If the name of the file changes, change it on npm too. If you use a token, [pass it to the publish action](../README.md#publish-with-a-token).
- **Squash merges.** Set the default commit message to the pull request title, as in the [quick start](../README.md#quick-start).
- **Protected tags.** If a ruleset lets only some users or apps create `v*` tags, see [Protected tags](../README.md#protected-tags).
- **Scripts.** In a Bun project, some scripts of `package.json` [do not run](../README.md#bun-projects) when the package is published.

### 5. Watch the first release

Merge a small fix, and look at the three jobs. If finalize fails, run it again. If your project already had a release tag with a GitHub release, the next merge would also complete it.

## Going back

mergeship creates the same kind of tags and GitHub releases, so you can restore the old workflow and settings at any time. First make sure that the newest version on npm has its tag, because semantic-release looks only at tags.
