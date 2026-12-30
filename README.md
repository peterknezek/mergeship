# mergeship

mergeship releases your npm package when you merge. It reads the commits since the last release, works out the next version, writes the release notes, and lets your own job build and publish the package. Only after the package is on npm does it create the git tag and the GitHub release.

> [!WARNING]
> **mergeship is not released yet, so the workflow below does not work today.**
> The name, the license and the path of the actions are not final. `owner/mergeship` stands for the future repository.
> All tests so far run on a developer's machine against a local stand-in for GitHub and npm. See [what is not proven yet](#what-is-not-proven-yet).
> You can already [try the planning step](#try-it-on-your-computer) on your own project. It changes nothing.

Why publish first and tag last? Many tools create the tag first. If the publish then fails, for example because a token has expired, the repository names a version that nobody can install. With mergeship a failed publish leaves no tag, and you run the job again.

mergeship is for a repository on GitHub that holds one npm package, uses GitHub Actions, and writes [Conventional Commits](https://www.conventionalcommits.org). It does not support monorepos, pre-releases or maintenance branches.

## Quick start

**1. Copy this workflow** to `.github/workflows/release.yml`. Change the install, test and build steps to your own.

```yaml
# .github/workflows/release.yml
name: Release

on:
  push:
    branches: [main]

concurrency:
  group: release
  cancel-in-progress: false

permissions: {} # nothing by default; each job asks for what it needs

jobs:
  plan:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: read
    outputs:
      released: ${{ steps.plan.outputs.released }}
      version: ${{ steps.plan.outputs.version }}
      sha: ${{ steps.plan.outputs.sha }}
      heal: ${{ steps.plan.outputs.heal }}
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: owner/mergeship/action/plan@v1
        id: plan

  publish:
    needs: plan
    if: needs.plan.outputs.released == 'true'
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@v7
        with:
          ref: ${{ needs.plan.outputs.sha }}
          persist-credentials: false
      - uses: oven-sh/setup-bun@v2
      - run: bun install --frozen-lockfile
      - run: bun test
      - run: bun run build
      - uses: owner/mergeship/action/publish@v1

  finalize:
    needs: [plan, publish]
    # after a successful publish, or for healing when there is nothing to publish
    if: >-
      !cancelled() && needs.plan.result == 'success' &&
      (needs.publish.result == 'success' ||
      (needs.publish.result == 'skipped' &&
      needs.plan.outputs.released == 'false' &&
      needs.plan.outputs.heal == 'true'))
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - uses: owner/mergeship/action/finalize@v1
```

The three jobs keep permissions apart:

| Job | What it does | What it may do |
| --- | --- | --- |
| `plan` | Decides whether to release, the version and the notes. This decision is called the plan | Read the repository |
| `publish` | Builds and publishes the planned commit, with your steps | Publish to npm |
| `finalize` | Creates the release tag and the GitHub release | Write to the repository. It runs none of your code |

The example shows version tags because they are easy to read. In your repository, pin the actions of others by commit SHA.

**2. Let the workflow publish.** On npm, open the settings of your package and add a [trusted publisher](https://docs.npmjs.com/trusted-publishers): your GitHub owner, your repository, and the file name `release.yml`. You then need no npm token.

- Only a package that already exists can have a trusted publisher. For a new package, publish the first version [with a token](#publish-with-a-token).
- Trusted publishing needs npm 11.5.1 or newer and Node.js 22.14 or newer in the publish job, also for a Bun project. If the runner has an older npm, run `npm install --global npm@11` before the publish step.

**3. Make pull request titles count.** If you squash and merge, the title of the pull request becomes the commit, and mergeship reads it. In the GitHub settings of the repository, under "Allow squash merging", set the default commit message to the pull request title. With GitHub's own default, a pull request with one commit uses the message of that commit instead of the title.

**4. Merge something**, such as a pull request with the title `fix: handle an empty file`. A merge with nothing to release ends green and does nothing more.

If the package or the repository already has versions, read [Existing projects](#existing-projects) first. If you use semantic-release, follow the [migration guide](docs/migrating-from-semantic-release.md).

### Projects with npm or pnpm

Replace the Bun steps of the `publish` job. For npm:

```yaml
- uses: actions/setup-node@v6
  with:
    node-version: 24
- run: npm ci
- run: npm test
- run: npm run build
```

mergeship finds the package manager from your lockfile.

### Preview a pull request

Copy [`examples/preview.yml`](examples/preview.yml) to `.github/workflows/preview.yml`. Each pull request then shows the version that merging it would release, in the job summary and in one comment.

- Set `merge-method` to the way you merge: `squash`, `merge` or `rebase`.
- For a pull request from a fork, the preview is only in the job summary, because the token may not write comments there.
- A preview for `squash` looks only at the title. A `BREAKING CHANGE:` line that GitHub copies from the description or the commits counts after the merge, but the preview does not show it. The same goes for a description that GitHub copies into a merge commit.
- A preview uses no npm token, so it does not work for a package that can be read only with a token.

## Which version comes next

| Commit since the last release | Next version after `1.2.3` |
| --- | --- |
| `fix: …` or `perf: …` | `1.2.4` |
| `feat: …` | `1.3.0` |
| `feat!: …`, or any type with `!` | `2.0.0` |
| Any type with a line that starts with `BREAKING CHANGE:` in the message | `2.0.0` |
| `docs: …`, `chore: …` and every other type | No release |
| A message that is not a Conventional Commit, without such a line | No release. mergeship lists it as a warning |

- `BREAKING CHANGE:` counts in any letter case, in merge commits, and as a `* ` bullet in the message of a squash merge.
- The biggest change wins. The first release is always `1.0.0`.
- Below `1.0.0` the rules are the same: a breaking change after `0.4.2` gives `1.0.0`.
- The last release comes from the release tags and from npm. The `version` in `package.json` is ignored, and mergeship commits nothing.
- **Leave a commit out:** put `[skip release]` in its first line. Its change still ships with the next release. A breaking change cannot be left out.
- **Reverts:** a commit and its revert cancel each other out if neither has been released. A revert of a released commit gives a patch.
- **How a revert finds its commit:** GitHub's revert button and `git revert` write what mergeship needs. If you write the message yourself, quote the first line, as in `Revert "feat: add search"`. The pull request number at its end can be left out. If several commits have the same first line, the newest one counts, unless you add the line `This reverts commit <sha>.` or `Reverts #42`.

## Try it on your computer

You need git and [Bun](https://bun.sh) 1.5 or newer. mergeship is not on npm yet, so run it from its source:

```sh
git clone https://github.com/owner/mergeship.git
cd mergeship
bun install
bun src/cli.ts plan --dry-run --cwd ../your-project
```

Your project needs its full history and its tags (`git fetch --tags`). `--dry-run` works on any branch, writes no files and does not run your notes command. It reads npm. The output looks like this:

```text
last release  v1.2.4 (3 commits ago)
commits       a830173 feat: add glob support (#42)
              2ec1ba0 fix: handle empty mock folder (#44)
              aa13e33 docs: update readme
bump          minor
next version  1.3.0
1.3.0
```

Only the last line goes to standard output, so a script can use it:

```sh
VERSION=$(bun src/cli.ts plan --dry-run --quiet --cwd ../your-project)
```

Start it in the folder of mergeship, as here, and not in one that you do not trust: Bun reads `.env` and `bunfig.toml` in the current folder ([why this matters](#command-line)).

`VERSION` is empty if there is nothing to release. To see what a pull request would do, add its title:

```sh
bun src/cli.ts plan --dry-run --pr-title "feat!: drop Node 20" --cwd ../your-project
```

## Existing projects

Run the [dry run](#try-it-on-your-computer) before you add the workflow, and check the last release it finds.

- **Versions that mergeship does not count.** A version on npm counts only if mergeship can tell which commit it was built from. If it cannot, it warns and names the version. Add a release tag, such as `v1.2.3`, to that commit.
- **Old tags without a GitHub release.** mergeship completes releases that miss their tag or GitHub release. This is called healing. If an old tag has a GitHub release and newer tags do not, the first run creates a GitHub release for each newer tag, up to 99. To see them before, set `GITHUB_TOKEN` to a token that can read the repository, and look for the lines that start with `heal` in the dry run. To avoid it, create a GitHub release for your newest tag first.
- **No GitHub releases at all.** Then nothing old is healed.
- **`package.json`.** It must be in the root of the repository, have a `name`, and not have `"private": true`.
- **Other tag names.** Release tags start with `v`. Set `tag_prefix` in [`mergeship.toml`](#configuration) if yours do not.

## Publishing

### Publish with a token

Use a token for the first version of a new package, for a restricted package, or if you cannot use trusted publishing. Store it as a secret, and pass it only to the publish action, so that your build does not see it:

```yaml
- uses: owner/mergeship/action/publish@v1
  with:
    token: ${{ secrets.NPM_TOKEN }}
```

If you also pass it to the plan action as `registry-token`, an expired token stops the run before the build.

For a restricted package, first set `access = "restricted"` under `[publish]` in [`mergeship.toml`](#configuration), because the default is `public`. Such a package can be read only with a token, so all three jobs need one. Pass `registry-token` to the plan action and `token` to the publish action. The finalize action has no input for it, so set the variable for that job:

```yaml
finalize:
  env:
    NPM_TOKEN: ${{ secrets.NPM_TOKEN }}
```

### Private registries

Set the address for every job, at the top level of the release workflow and of the preview:

```yaml
env:
  NPM_CONFIG_REGISTRY: https://npm.example.com/
```

Trusted publishing is for npm only. So [use a token](#publish-with-a-token), and remove `id-token: write` from the `publish` job.

mergeship does not take the address from your project. If `.npmrc`, `bunfig.toml`, `pnpm-workspace.yaml` or `publishConfig` names another registry for the package, it stops with exit code 2.

If your project only installs through a mirror and publishes to npm, say so in `package.json`. This wins over a general registry in the other files, but not over one for the scope of the package:

```json
"publishConfig": { "registry": "https://registry.npmjs.org/" }
```

The registry must keep the `gitHead` field of a version, because it tells which commit the version was built from.

### Bun projects

Bun supports neither trusted publishing nor provenance. For those, Bun packs the package and npm publishes it. Then the scripts `prepublishOnly`, `publish` and `postpublish` **do not run**, and mergeship warns about them. Run what they do in a step before the publish action.

### Provenance

Provenance is a public record of where a package was built. It is on by default where npm accepts it: for a public package from a public repository, on a GitHub runner, in a job with `id-token: write`. Elsewhere mergeship leaves it off and says why.

### Without a registry

For a project that only needs tags and GitHub releases, add a `mergeship.toml`:

```toml
[publish]
registry = "none"
```

Then remove the `publish` job, and change the start of the `finalize` job:

```yaml
finalize:
  needs: plan
  if: needs.plan.outputs.released == 'true' || needs.plan.outputs.heal == 'true'
```

## Release notes

Without any setup, the notes list breaking changes, features, bug fixes, performance and reverts, with links and authors.

To write them yourself, set a notes command: any program, also one that asks an AI model. Set `command` under `[notes]` in `mergeship.toml`, or the input `notes-command` of the plan action.

```toml
[notes]
command = "bun run scripts/release-notes.ts"
```

The command reads the plan as JSON from the file in `MERGESHIP_INPUT` and writes Markdown to the file in `MERGESHIP_OUTPUT`:

```ts
// scripts/release-notes.ts
const plan = await Bun.file(process.env.MERGESHIP_INPUT!).json();
await Bun.write(
  process.env.MERGESHIP_OUTPUT!,
  `Welcome to ${plan.version}!\n\n${plan.default_notes}`,
);
```

- If the command fails, takes too long or writes nothing, the default notes are used. It never stops a release.
- It decides only the text. It cannot change the version, and it does not run for previews or healed releases.
- It runs in the plan job, after the checkout. Install what it needs in a step before.
- Commits and pull requests are written by others. If you send them to an AI model, tell it to treat them as data.
- Do not give the plan job write permissions, because the command gets its `GITHUB_TOKEN`. It does not get the npm token.
- mergeship removes HTML comments and scripts from the notes. It also stops mentions from notifying people who are not authors of the release.

## When something fails

Every error says what happened, what was changed, and what to do next. Usually you fix the cause and choose "Re-run failed jobs" on GitHub.

| What failed | What to do |
| --- | --- |
| `plan` | Fix what the message names, then run it again. Nothing was changed |
| Your build or tests | Merge a fix. The next run plans again and includes it |
| `publish` | Run the failed jobs again. It first looks whether the version is on the registry, so it is never published twice |
| `finalize` | Run the failed jobs again. If you do not, the next merge heals the release |
| `finalize` of the **first release** | **Run the failed jobs again yourself.** The next merge does not heal it |

- The plan is kept for 7 days, so run failed jobs again within that time. For a first release that is older, create the tag and the GitHub release by hand on the commit it was built from.
- If `plan` stops because releases to heal cannot be looked for, a request to GitHub or npm failed. Run it again later. It does not go on, because after a new release the older ones are no longer healed.
- "Not published, because a higher version is already released" on an old run needs no action. The higher version contains its commits.

### Protected tags

If a ruleset on GitHub restricts who can create tags such as `v*`, finalize can be refused. The package is then published, but has no tag. GitHub documents this way around it:

1. Create a GitHub App with the permission `contents: write`, and install it on the repository.
2. Add the app to the bypass list of the ruleset.
3. In the finalize job, create a token of the app, and pass it to the finalize action as `github-token`.

Whether the default token can be put on that list is [not proven yet](#what-is-not-proven-yet). A ruleset that only stops changing or deleting tags is no problem, because mergeship never does either.

### Workflows that start on a release

GitHub starts no other workflow for a tag or a GitHub release made with the default token. If you need that, pass the token of a GitHub App as `github-token`, or add a job after `finalize`.

## Reference

### Actions

An input without a default is passed on only if you set it. Otherwise [`mergeship.toml`](#configuration) counts, and then the default given there.

#### `action/plan`

| Input | Default | Meaning |
| --- | --- | --- |
| `branch` | | Release branch |
| `tag-prefix` | | Text before the version in a release tag |
| `notes-command` | | Command that writes the notes |
| `notes-timeout` | | Longest run of that command |
| `registry-token` | | Token of the registry, checked before the build. Needed for a restricted package |
| `dry-run` | `false` | `true` to only look, on any branch. The next jobs then get no plan |
| `merge-method` | | Preview of a pull request, with `dry-run`: `squash`, `merge` or `rebase`. Without it, `squash` |
| `pr-title` | | Preview of a pull request, with `dry-run`: its title |
| `github-token` | `${{ github.token }}` | Reads pull requests and GitHub releases, and writes the comment of a preview |
| `require-attestation` | `false` | `true` to stop on a self-hosted runner without the GitHub CLI, instead of a warning |

| Output | Meaning |
| --- | --- |
| `released` | `true` if the plan contains a release. It is not published yet |
| `version` | Planned version, such as `1.3.0`. Empty without a release |
| `tag` | Planned release tag, such as `v1.3.0`. Empty without a release |
| `sha` | Planned commit. Check it out to build |
| `bump` | `major`, `minor`, `patch` or `none` |
| `previous` | Version of the last release. Empty for the first one |
| `heal` | `true` if there are releases to heal |
| `notes-file` | Path of the notes. Empty with `dry-run` |
| `plan-file` | Path of the plan. Empty with `dry-run` |

#### `action/publish`

| Input | Default | Meaning |
| --- | --- | --- |
| `version` | | Version to publish. Without it, the plan of this workflow run counts. With it, nothing checks that the planned commit is checked out |
| `registry` | | `npm`, or `none` to publish nothing |
| `package-manager` | | `bun`, `npm` or `pnpm` |
| `access` | | `public` or `restricted` |
| `provenance` | `true` | `false` to publish without provenance. `true` leaves it to `mergeship.toml` |
| `token` | | Token of the registry. Not needed with trusted publishing |
| `require-attestation` | `false` | As for `action/plan` |

| Output | Meaning |
| --- | --- |
| `published` | `true`, or `skipped` if there was nothing to do |

#### `action/finalize`

| Input | Default | Meaning |
| --- | --- | --- |
| `github-token` | `${{ github.token }}` | Creates the tag and the GitHub release. Needs `contents: write` |
| `verify-publish` | `true` | `false` to not check that the version is on the registry |
| `make-latest` | `auto` | Mark the GitHub release as the latest: `true`, `false`, or `auto` if it is the highest |
| `require-attestation` | `false` | As for `action/plan` |

| Output | Meaning |
| --- | --- |
| `tag` | The release tag. Empty if there was only something to heal |
| `release-url` | Address of the GitHub release. Empty if there was only something to heal |

Each action downloads the mergeship binary of its own version, and checks its checksum and where it was built before it runs. This needs `bash`, `curl`, `jq` and the GitHub CLI `gh`, which GitHub's runners have. In a container of your own, install them.

### Configuration

You need no config file. To change a default, add `mergeship.toml` to the root of the repository. This example shows the defaults:

```toml
# branch = "main"          # default: the default branch on GitHub
tag_prefix = "v"

[publish]
registry = "npm"
access = "public"
provenance = true
# package_manager = "bun"  # default: from the lockfile

[notes]
# command = "bun run scripts/release-notes.ts"
timeout = "5m"
max_bytes = 100000

[notes.groups]
breaking = "Breaking Changes"
feat = "Features"
fix = "Bug Fixes"
perf = "Performance"
revert = "Reverts"
```

| Key | Meaning |
| --- | --- |
| `branch` | Release branch |
| `tag_prefix` | Text before the version in a release tag. Can be empty |
| `publish.registry` | `npm`, or `none` for a project that is not published |
| `publish.access` | `public` or `restricted` |
| `publish.provenance` | `false` to publish without provenance |
| `publish.package_manager` | `bun`, `npm` or `pnpm` |
| `notes.command` | Command that writes the notes |
| `notes.timeout` | Longest run of that command, such as `90s` or `5m`. At most `30m` |
| `notes.max_bytes` | Longest notes from that command. At most `100000` |
| `notes.groups.breaking` | Heading of the breaking changes |
| `notes.groups.feat` | Heading of the features |
| `notes.groups.fix` | Heading of the fixes |
| `notes.groups.perf` | Heading of the performance changes |
| `notes.groups.revert` | Heading of the reverts |

An unknown key or a wrong value is an error. A flag wins over the file.

### Command line

The actions only call the command line, so you can use it on other CI systems too.

> [!NOTE]
> `bunx mergeship` and running from source start Bun first. Bun reads `.env` and `bunfig.toml` in the current folder before mergeship starts, so a `preload` there **runs code of the project**, and `.env` can set variables such as `NPM_CONFIG_REGISTRY`. The binaries, which the actions use, ignore both files. In a job that can write to the repository, use a binary, or start it in an empty folder with `--cwd`.

| Command | What it does |
| --- | --- |
| `mergeship plan` | Decides the next version, and writes the plan and the notes |
| `mergeship stamp <version>` | Sets the version and the commit in `package.json`, and the version in `jsr.json` if there is one. Commits nothing |
| `mergeship publish` | Stamps the planned version and publishes it, unless that is done |
| `mergeship finalize` | Creates the release tag and the GitHub release, and heals older releases |
| `mergeship help [command]` | Shows the commands, or the flags of one |
| `mergeship --version` | Shows the version of mergeship |

#### Flags of every command

| Flag | Meaning |
| --- | --- |
| `--cwd <path>` | Folder of the repository. Default: the current folder |
| `--config <path>` | Config file. Default: `mergeship.toml`, if there is one |
| `--plan-dir <path>` | Folder of the plan files. Default: `.mergeship` |
| `--json` | Prints the result as one JSON object |
| `--quiet` | Shows only warnings and errors |
| `--verbose` | Shows details |
| `--no-color` | Does not color the logs |
| `-h`, `--help` | Shows the help text |

#### Flags of `plan`

| Flag | Meaning |
| --- | --- |
| `--dry-run` | Only looks: writes no plan, runs no notes command, works on any branch |
| `--branch <name>` | Release branch |
| `--tag-prefix <prefix>` | Text before the version in a release tag |
| `--notes-command <cmd>` | Command that writes the notes |
| `--notes-timeout <duration>` | Longest run of that command |
| `--merge-method <method>` | Previews a pull request, with `--dry-run`: `squash`, `merge` or `rebase` |
| `--pr-title <title>` | Previews a pull request, with `--dry-run`: its title |

#### Flags of `publish`

| Flag | Meaning |
| --- | --- |
| `--version <version>` | Version to publish. Default: from the plan |
| `--registry <kind>` | `npm`, or `none` to publish nothing |
| `--package-manager <name>` | `bun`, `npm` or `pnpm` |
| `--access <level>` | `public` or `restricted` |
| `--no-provenance` | Publishes without provenance |

#### Flags of `finalize`

| Flag | Meaning |
| --- | --- |
| `--no-verify-publish` | Does not check that the version is on the registry |
| `--make-latest <when>` | `true`, `false` or `auto` |

### Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success. Also if there is nothing to release, or if it was done before |
| 1 | Unexpected error, probably a bug in mergeship |
| 2 | Wrong use or configuration, such as an unknown flag or a shallow clone |
| 3 | A check before the release failed, such as an expired token or a taken version |
| 4 | GitHub or the registry did not answer or refused a request |
| 5 | Refused, because the result would be wrong. Such as a tag on another commit, or an old plan after a higher release |

### Environment variables

GitHub Actions sets most of these. Tokens are read only from here, never from a flag.

| Variable | Meaning |
| --- | --- |
| `GITHUB_TOKEN` | Token for GitHub. `finalize` needs it. Without it, `plan` heals nothing and gives no authors |
| `NPM_TOKEN`, `NODE_AUTH_TOKEN` | Token of the registry. `NPM_TOKEN` wins. The placeholder that `actions/setup-node` sets for a missing token counts as none |
| `NPM_CONFIG_REGISTRY` | Address of the registry. Default: npm |
| `GITHUB_REPOSITORY` | The repository, such as `owner/repo`. Default: from the git remote `origin` |
| `GITHUB_API_URL`, `GITHUB_SERVER_URL` | Addresses of GitHub |
| `GITHUB_REF`, `GITHUB_SHA`, `GITHUB_BASE_REF`, `GITHUB_EVENT_PATH`, `GITHUB_WORKFLOW_REF` | What started the job: its branch, commit, pull request, event and workflow |
| `GITHUB_OUTPUT`, `GITHUB_STEP_SUMMARY` | Files for the outputs and the job summary |
| `ACTIONS_ID_TOKEN_REQUEST_URL`, `ACTIONS_ID_TOKEN_REQUEST_TOKEN` | Trusted publishing. Set in a job with `id-token: write` |
| `NO_COLOR`, `CI` | Turn off colors |

mergeship sets these for the notes command:

| Variable | Meaning |
| --- | --- |
| `MERGESHIP_INPUT` | Path of a copy of the plan |
| `MERGESHIP_OUTPUT` | Path of the file for the notes |
| `MERGESHIP_VERSION`, `MERGESHIP_TAG`, `MERGESHIP_PREVIOUS` | Planned version, its tag, and the version before |

The notes command gets all other variables of the job, except `NPM_TOKEN`, `NODE_AUTH_TOKEN`, `GITHUB_OUTPUT`, `GITHUB_ENV`, `GITHUB_PATH`, `GITHUB_STATE` and `GITHUB_STEP_SUMMARY`.

## What is not proven yet

mergeship has not made a real release. These points wait for a trial with real accounts:

- A whole release on GitHub and npm: trusted publishing, provenance, and how long npm takes to show a new version.
- That npm keeps the source commit of a package that `bun publish` uploads.
- A restricted package with trusted publishing. Use a token for now.
- That the actions may read the releases and build records of mergeship from another repository.
- That the default token can create protected tags.
- That the preview changes its own comment instead of adding a second one, and that running failed jobs again finds the plan.
- Windows and Intel Macs. On Linux, only a part of the tests has run.

## More

- [Glossary](GLOSSARY.md): what the words mean
- [Implementation guide](doc/mergeship%20implementation%20guide.md): every rule and its reason
- [Contributing](CONTRIBUTING.md)
- [Security](SECURITY.md)

mergeship sends nothing to anyone but GitHub and your registry. A license is not chosen yet.
