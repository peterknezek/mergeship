# Running GitHub Actions locally

Researched 2026-12-29 against act 0.2.99, from its source at that tag. Tried on 2026-12-30 with `scripts/act.ts`, which owns the flags below and runs the examples against the local server. [What the runs showed](#what-the-runs-showed) wins over the rest of this document, whose commands are otherwise **untested**.

## Short answer

Use [act](https://github.com/nektos/act) as an optional debugging tool for the three composite actions and the wiring between jobs. Do not make it a test seam or a release gate. Add [actionlint](https://github.com/rhysd/actionlint) as a cheap check on every pull request.

- act is the best fit. It is active: [0.2.99](https://github.com/nektos/act/releases/tag/v0.2.99) came out on 2026-11-28, the third release that month.
- It can exercise what the CLI seam cannot: `action.yml` inputs and outputs, the job `if:` rules, and passing the plan as an artifact.
- It cannot prove permissions, concurrency, protected tags, trusted publishing, or macOS and Windows. The sandbox repository stays the acceptance check.

Three things to know before the first run:

1. **act picks up your real GitHub token.** If you pass no `GITHUB_TOKEN`, it runs `gh auth token` and uses the result ([source](https://github.com/nektos/act/blob/v0.2.99/cmd/root.go#L434)). See [Safety](#safety).
2. **The release workflow in the guide does not run unchanged.** The publish job checks out `ref: <planned SHA>`, which makes act do a real clone from GitHub instead of using local files (item 7).
3. **The newest artifact actions fail.** `upload-artifact` v7 and `download-artifact` v8 do not work with act 0.2.99; v4 does (item 3).

## What you need

| Need | On this Mac | Notes |
| --- | --- | --- |
| Docker | Ready: Docker Desktop 4.83.0, engine 29.6.2, arm64, 8 CPUs, 8.3 GB | act needs a [Docker Engine API](https://nektosact.com/installation/index.html); Podman is not guaranteed |
| act | Missing | `brew install act` ([0.2.99](https://formulae.brew.sh/formula/act)) |
| actionlint | Missing | `brew install actionlint` ([1.7.12](https://formulae.brew.sh/formula/actionlint)) |
| Bun | Ready: 1.5.0 in `~/.bun/bin` | That folder is not on the `PATH` of non-interactive shells, so scripts need the full path |
| Disk | About 280 GB free | See the image table |

`gh extension install https://github.com/nektos/gh-act` gives the [same version](https://github.com/nektos/gh-act/releases) as `gh act`. Pick one; the Homebrew version is simpler to call from a script.

### Docker 29

Use act 0.2.99 or newer. Earlier versions could misjudge which platform a local image was for, because Docker 29 can store several platforms under one tag. The fix was [merged on 2026-11-27](https://github.com/nektos/act/pull/6261) and is in 0.2.99. This Mac uses the affected storage type (`overlayfs`). The [original report](https://github.com/nektos/act/issues/6194) (2026-10-01) is still open.

Two open problems were reported with 0.2.99 on newer Docker 29 versions:

- The last line of a step's output is [lost if it has no trailing newline](https://github.com/nektos/act/issues/6282) (2026-12-06). mergeship should end its output with a newline anyway.
- All jobs share one tool cache volume, which [hides the image's own tools and keeps old ones](https://github.com/nektos/act/issues/6288) (2026-12-11). A local run could therefore use a mergeship binary cached by an earlier run.

I found no open report that act fails outright on Docker 29.

### Images and memory

| Image | arm64 download | Use |
| --- | --- | --- |
| `ghcr.io/catthehacker/ubuntu:act-latest` | 569 MB | Default choice |
| `ghcr.io/catthehacker/ubuntu:gh-latest` | 597 MB | Same, [plus the `gh` CLI](https://github.com/catthehacker/docker_images#images-available) |
| `ghcr.io/catthehacker/ubuntu:full-24.04` | 10.9 GB | Copy of the real runner; not needed |

Sizes are compressed layer totals read from the registry on 2026-12-29; unpacked size is larger. For the full image, act itself [warns](https://github.com/nektos/act/blob/v0.2.99/cmd/root.go#L756) of 53.1 GB of storage and asks for 75 GB free. `act-latest` is [Ubuntu 26.04](https://github.com/catthehacker/docker_images#images-available), the same release as GitHub's [`ubuntu-latest`](https://github.com/actions/runner-images#available-images).

I found no documented memory requirement for act. 8.3 GB should be enough: Docker Desktop itself asks for [4 GB](https://docs.docker.com/desktop/setup/install/mac-install/), image size uses disk rather than memory, and mergeship's jobs run one after another. A matrix build runs jobs in parallel and could be tighter. Docker's limit defaults to [half the Mac's memory](https://docs.docker.com/desktop/settings-and-maintenance/settings/) and can be raised.

## How to use it

Everything here is **untested**. Run it against a throwaway fixture repository, never against the mergeship repository or a real project.

### 1. Lint first

```sh
actionlint
```

It checks [expressions, `needs`, permissions, and composite action metadata](https://github.com/rhysd/actionlint/blob/main/docs/checks.md) without Docker.

### 2. Prepare the fixture

A temporary git repository with no remote, a few commits, a tag, and a copy of the release workflow with these changes:

```yaml
jobs:
  plan:
    # outputs, permissions as in the guide
    steps:
      - name: Refuse to run with a real token
        run: test -z "$T"
        env:
          T: ${{ github.token }}
      - uses: actions/checkout@v4
        with: { fetch-depth: 0, persist-credentials: false }
      - uses: peterknezek/mergeship/action/plan@v1
        id: plan
        with:
          github-token: local-fake-token

  publish:
    # needs, if as in the guide
    steps:
      - uses: actions/checkout@v4        # no ref: act copies the local repository
      - run: git checkout --detach "$SHA"
        env:
          SHA: ${{ needs.plan.outputs.sha }}
      - uses: peterknezek/mergeship/action/publish@v1
        with:
          token: local-fake-token
          provenance: false

  finalize:
    # needs, if as in the guide
    steps:
      - uses: peterknezek/mergeship/action/finalize@v1
        with:
          github-token: local-fake-token
```

Keep the `if:` expressions identical to the published workflow, since they are what this run is meant to test.

### 3. Run the release workflow

Start the fake GitHub and npm server from the test suite on the Mac, here on port 4010. Then:

```sh
MERGESHIP="$HOME/projects/mergeship"
FIXTURE="/path/to/throwaway-fixture"

act push \
  -C "$FIXTURE" \
  -W .github/workflows/release.yml \
  -P ubuntu-latest=ghcr.io/catthehacker/ubuntu:act-latest \
  --container-architecture linux/arm64 \
  --container-daemon-socket - \
  --network bridge \
  --local-repository "peterknezek/mergeship@v1=$MERGESHIP" \
  --artifact-server-path "$(mktemp -d)" \
  --env GITHUB_REPOSITORY=mergeship-local/fixture \
  --env GITHUB_API_URL=http://host.docker.internal:4010 \
  --env NPM_CONFIG_REGISTRY=http://host.docker.internal:4010/ \
  -s GITHUB_TOKEN= \
  --rm
```

| Flag | Why |
| --- | --- |
| `-s GITHUB_TOKEN=` | The empty value stops act from fetching your real token. A fake value here would also be used to [clone public actions](https://github.com/nektos/act/blob/v0.2.99/pkg/common/git/git.go#L294), which is reported to fail ([#1301](https://github.com/nektos/act/issues/1301), open since 2022-08-11) |
| `--local-repository` | Makes `peterknezek/mergeship/...@v1` use [your working copy](https://github.com/nektos/act/blob/v0.2.99/pkg/runner/local_repository_cache.go#L25), so the released form of `uses:` is tested without a release |
| `--container-daemon-socket -` | Otherwise every job container can [control Docker on the Mac](https://github.com/nektos/act/blob/v0.2.99/SECURITY_AUDIT.md#residual-risk) |
| `--network bridge` | act defaults to host networking, which in Docker Desktop is an [opt-in setting](https://docs.docker.com/engine/network/drivers/host/#docker-desktop) |
| `GITHUB_REPOSITORY` | Without a GitHub remote, act [pretends to be `nektos/act`](https://github.com/nektos/act/blob/v0.2.99/pkg/model/github_context.go#L173) |

Put this in a script rather than in `.actrc`. Since the 2026 security fixes, a project's `.actrc` may set only [a safe subset of flags](https://github.com/nektos/act/blob/v0.2.99/cmd/actrc.go#L26), which leaves out the network, socket, artifact and local repository flags.

### 4. Run the pull request preview

```json
{
  "action": "edited",
  "number": 7,
  "pull_request": {
    "number": 7,
    "title": "feat: add glob support",
    "head": { "ref": "glob", "repo": { "fork": true, "full_name": "someone/fixture" } },
    "base": { "ref": "main", "repo": { "full_name": "mergeship-local/fixture" } }
  }
}
```

Use the same flags with `act pull_request`, `-W .github/workflows/preview.yml` and `-e pr.json`. To test the fork case, make the fake server answer 403 to the comment request, because act does not reduce the token for forks.

GitHub checks out a [merge commit](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request) for pull requests, while act copies whatever is checked out. Create that merge commit in the fixture first.

### 5. Test the installer

The installer can be tested without a bypass if the fake server also serves the release lookup, a `linux-arm64` binary and `checksums.txt`. The default image is not listed as containing `gh`, so the installer should take the guide's "checksum only, with a warning" path. The attestation check itself needs the real GitHub.

## What it can and cannot prove

"Yes" means act's source supports it, not that it was tried with mergeship.

| # | Item | With act 0.2.99 | Detail |
| --- | --- | --- | --- |
| 1 | `needs`, outputs, `!cancelled()`, `skipped` | **Yes**, except cancellation | Skipped jobs get the result [`skipped`](https://github.com/nektos/act/blob/v0.2.99/pkg/runner/run_context.go#L877), and later jobs still evaluate their `if:`. A job's result is only ever `success`, `failure` or `skipped`, [never `cancelled`](https://github.com/nektos/act/blob/v0.2.99/pkg/runner/job_executor.go#L157) |
| 2 | Composite actions | **Yes**, but more forgiving | See [below](#item-2-what-an-action-knows-about-itself) |
| 3 | Artifacts between jobs | **v4 only** | Needs `--artifact-server-path`. v7/v8 fail ([#6114](https://github.com/nektos/act/issues/6114), open since 2026-06-14; [fix](https://github.com/nektos/act/pull/6174) not merged). v6 upload was also reported broken ([#6021](https://github.com/nektos/act/issues/6021), closed as stale 2026-11-15), and the strict check behind it is [still there](https://github.com/nektos/act/blob/v0.2.99/pkg/artifacts/artifacts_v4.go#L264) |
| 4 | Output, summary, token, API address | **Yes** | The summary is [printed to the log](https://github.com/nektos/act/blob/v0.2.99/pkg/runner/step.go#L57), not rendered; act's docs still say it is discarded. [`GITHUB_API_URL` can be overridden](https://github.com/nektos/act/blob/v0.2.99/pkg/runner/run_context.go#L1039). Containers reach the Mac at [`host.docker.internal`](https://docs.docker.com/desktop/features/networking/networking-how-tos/) |
| 5 | `permissions`, `concurrency`, protected tags | **No** | act [ignores](https://nektosact.com/not_supported.html) the first two; neither is in its [workflow model](https://github.com/nektos/act/blob/v0.2.99/pkg/model/workflow.go#L19). Tag protection is a [GitHub ruleset](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets), enforced by the server |
| 6 | OIDC, trusted publishing, provenance | **No** | act [does not define the OIDC address](https://nektosact.com/not_supported.html) ([#2500](https://github.com/nektos/act/issues/2500), closed as stale 2026-11-18). npm accepts trusted publishing [only from cloud-hosted runners](https://docs.npmjs.com/trusted-publishers), and [the same goes for provenance](https://docs.npmjs.com/generating-provenance-statements). Only the request can be faked, see [below](#item-6-faking-the-oidc-request) |
| 7 | `actions/checkout` | **Partly** | See [below](#item-7-checkout) |
| 8 | Event payloads | **Partly** | You write the JSON. act does [not filter on branches or types](https://github.com/nektos/act/blob/v0.2.99/pkg/model/planner.go#L201), so `on: push: branches: [main]` is not tested. On GitHub, [fork pull requests get a read-only token and no secrets](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflows-in-forked-repositories); act does not imitate that |
| 9 | macOS, Windows, processor type | **Linux arm64 only** | See [below](#item-9-other-systems-and-processors) |
| 10 | Re-run, cancel, single job | **Mostly no** | There is no re-run of failed jobs. `-j finalize` [also runs the jobs it needs](https://github.com/nektos/act/blob/v0.2.99/pkg/model/planner.go#L343). One Ctrl+C asks for [a graceful stop](https://github.com/nektos/act/blob/v0.2.99/pkg/common/context.go#L22), a second forces it |
| 11 | Secrets | **Risky by default** | See [Safety](#safety) |

### Item 2: what an action knows about itself

| Value | `uses: owner/repo/path@ref` | `uses: ./action/plan` |
| --- | --- | --- |
| `github.action_ref` | The ref as written, such as `v1` or a SHA | Empty |
| `github.action_repository` | `owner/repo` | Empty |
| `github.action_path` | Folder of the action | Folder of the action |

This holds for [GitHub's runner](https://github.com/actions/runner/blob/v2.339.1/src/Runner.Worker/ActionRunner.cs#L147) and for act ([remote](https://github.com/nektos/act/blob/v0.2.99/pkg/runner/step_action_remote.go#L217), [composite](https://github.com/nektos/act/blob/v0.2.99/pkg/runner/action_composite.go#L41)). Two consequences:

- GitHub says to read the ref and repository [through `env:`, not inside `run:`](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#github-context). From its source, act appears to allow both, so a mistake here could pass locally and fail on GitHub.
- An action called by local path cannot find its own release. mergeship's own workflow needs another way to get the binary, as the guide's bootstrap step already does.

This partly answers the guide's open question "Resolving the action ref to a release": the values exist and their form is known. Finding the release from them still needs testing.

### Item 6: faking the OIDC request

Setting `ACTIONS_ID_TOKEN_REQUEST_URL` and `ACTIONS_ID_TOKEN_REQUEST_TOKEN` to the fake server should exercise mergeship's identity check. The npm CLI [reads the same variables](https://github.com/npm/cli/blob/latest/lib/utils/oidc.js) and exchanges the token at the configured registry, so the exchange can be faked too. The CLI seam can do this without act. None of it proves that npm will accept the real identity.

### Item 7: checkout

- **Without `ref`,** act skips the action and [copies the local folder](https://github.com/nektos/act/blob/v0.2.99/pkg/runner/run_context.go#L1053). That includes `.git` with all history and local tags, and uncommitted files. Untracked files matching `.gitignore` [are left out](https://github.com/nektos/act/blob/v0.2.99/pkg/filecollector/file_collector.go#L178). `fetch-depth` has no effect, so a missing `fetch-depth: 0` goes unnoticed.
- **With `ref: ${{ needs.plan.outputs.sha }}`,** act compares the unevaluated text with the current ref, finds a difference, and runs the real action, which clones from GitHub. This fails for a commit that is not pushed. Related reports: [#2666](https://github.com/nektos/act/issues/2666) (open since 2025-02-13) and [#2392](https://github.com/nektos/act/issues/2392) (closed 2025-04-23).
- `--no-skip-checkout` always runs the real action, but needs a real, pushed repository.

Shallow clones are better tested at the CLI seam, where real git is already used.

### Item 9: other systems and processors

- **macOS:** `-P macos-latest=-self-hosted` runs steps [directly on the Mac](https://nektosact.com/usage/runners.html) with no container, and passes them [your whole shell environment](https://github.com/nektos/act/blob/v0.2.99/pkg/runner/run_context.go#L235). Do not use it for publish or finalize.
- **Windows:** not possible on a Mac.
- **Processor:** GitHub's `ubuntu-latest` is [x64](https://github.com/actions/runner-images#available-images), while the local container is arm64. A local run therefore tests the `linux-arm64` binary, not the one most users get.
- **Emulating x64:** `--container-architecture linux/amd64` can mislead the installer. act derives `RUNNER_ARCH` from [the Docker host](https://github.com/nektos/act/blob/v0.2.99/pkg/container/docker_run.go#L262), so it says `ARM64` inside an x64 container ([fix](https://github.com/nektos/act/pull/6169) open since 2026-08-27).

## Safety

A local run cannot tag or publish for real if it holds no real credential. The address overrides are a second layer, not the guarantee, because one missed override would reach the real service.

1. **Always pass `-s GITHUB_TOKEN=`** (empty). Give mergeship an obviously fake token through its input. GitHub answers invalid credentials with [401](https://docs.github.com/en/rest/authentication/authenticating-to-the-rest-api).
2. **Keep the first step** that fails if `github.token` is not empty.
3. **Use a fixture with no remote** and none of the files act reads by default: `.secrets`, `.env`, `.vars`, `.input`. Also keep `.npmrc` out, because the fixture folder is copied into the container.
4. **Never use `-self-hosted`.** Steps would run as you, with your npm login, SSH keys and `gh` session.
5. **Pass `--container-daemon-socket -`** and do not use `--bind`, which lets steps change local files.
6. **Never pass a bare name** such as `-s NPM_TOKEN`: act [reads its value from your shell](https://github.com/nektos/act/blob/v0.2.99/cmd/secrets.go).
7. **Never run plain `act` in a real project.** It runs every workflow that has a `push` trigger, whatever branch you are on.
8. **Check the fake server's log** after a run. Every expected write must be there; a missing one may have gone elsewhere.

A single script should own these flags, so nobody types them by hand.

For npm, a local run cannot obtain the trusted publishing identity (item 6). A real npm token would work from a laptop, though, so none may be present.

act has had serious security problems. Its [October 2026 audit](https://github.com/nektos/act/blob/v0.2.99/SECURITY_AUDIT.md) lists several critical ones, fixed since. Keep it updated and [run only workflows you trust](https://github.com/nektos/act/blob/v0.2.99/SECURITY.md), which rules out unreviewed pull requests. The artifact server listens on [the Mac's network address](https://github.com/nektos/act/blob/v0.2.99/pkg/artifacts/bind.go#L13), protected by a random key for each run.

## How it fits the test strategy

| Layer | Proves | Change |
| --- | --- | --- |
| Core functions | Rules | None |
| CLI against git and the fake server (main seam) | Behaviour, exit codes, writes | None |
| actionlint | Workflow and action files are well formed | **Add** to CI |
| act on a fixture | Action inputs and outputs, `if:` rules, plan artifact, installer | **Optional**, run by hand |
| Sandbox repository | Permissions, protected tags, OIDC, re-run, macOS, Windows | None |

The local run can reuse the main seam's fake server, so its extra cost is one fixture and one script.

Suggested changes to the spec:

- Under Testing Decisions, add that act is a debugging aid for the actions and that a passing local run is never evidence for acceptance.
- Add actionlint to the CI checks.
- Require the installer to use `GITHUB_API_URL` like the CLI does. Without that, its lookup cannot be tested against the fake server.
- Require the fake server to be startable on its own, and reachable from a container.

One decision for the actions milestone: which artifact version the actions pin. v4 works both on GitHub and in act. It is written for Node 20, which GitHub has [retired](https://github.blog/changelog/2025-09-19-deprecation-of-node-20-on-github-actions-runners/), but the current runner [runs such actions on Node 24](https://github.com/actions/runner/blob/v2.339.1/src/Runner.Worker/Handlers/HandlerFactory.cs#L58). I would choose the current version for users and accept that local runs need a v4 copy until act is fixed. Local testing should not decide what users get.

## Alternatives worth knowing

| Option | Status | When to use it |
| --- | --- | --- |
| [wrkflw](https://github.com/bahdotsh/wrkflw) | 0.9.0, 2026-11-26 | Second choice. It has its own versions of checkout and the artifact actions, so it may avoid items 3 and 7, but it tests less of the real thing. It [does not support permissions](https://github.com/bahdotsh/wrkflw#not-yet-supported), and warns that its push gate runs with your machine's credentials |
| [Runner.Client](https://github.com/ChristopherHX/runner.server) | 3.14.0, 2026-01-24; commits this week | A fork of GitHub's own runner with a local server, so it should be closer to real behaviour. Heavier: needs .NET, and its `gh` extension is known to crash on Apple Silicon |
| [Self-hosted runner](https://docs.github.com/en/actions/reference/runners/self-hosted-runners) on the Mac | 2.339.1, 2026-12-16 | Not a local mode: it runs real GitHub jobs with a real token. npm refuses trusted publishing from it, and GitHub says it should [almost never be used for public repositories](https://docs.github.com/en/actions/reference/security/secure-use#hardening-for-self-hosted-runners) |
| Debugging on GitHub | Built in | Best for what act cannot show. `gh run rerun RUN_ID --failed --debug` [re-runs failed jobs with debug logs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs) in the sandbox |

Not useful here:

- [github/local-action](https://github.com/github/local-action) comes from GitHub but supports only JavaScript and TypeScript actions, not composite ones.
- [action-tmate](https://github.com/mxschmitt/action-tmate) no longer works by default: the public tmate servers were shut down in July 2025.

I found no official GitHub tool that runs whole workflows locally.

## What the runs showed

On 2026-12-30, with act 0.2.99, Docker 29.6.2 on arm64 and the image `act-latest`:

| Point | Result |
| --- | --- |
| Server on `127.0.0.1` of the Mac | A container reaches it at `host.docker.internal`. It need not listen on other addresses |
| Artifacts with `--network bridge` | v4 and v5 work, from one job to the next. A VPN or a strict firewall was not tried. Act prints a harmless `panic serving` when an upload looks for an older artifact and there is none |
| `--local-repository` with three actions in subfolders of one repository | Works. `action_ref` and `action_repository` reach the installer through `env:` |
| The `if:` of publish and finalize | Right in all four cases: published, publish failed, nothing to release, healing only |
| Tool cache | Kept in the volume `act-toolcache` for all later runs. An empty `RUNNER_TOOL_CACHE` turns the installer's cache off, so the script sets it |
| Empty `GITHUB_TOKEN` | `github.token` is empty in the job. Act still clones the public artifact actions |
| Images without `gh` | The installer takes the way of a self-hosted runner: checksum only, with a warning |

Not tried: the ref inside `run:`, an interrupted publish, the memory of a real build, and the rate limits of `setup-bun`. The actions do not depend on the first. The sandbox must show the second, because act knows no cancelled jobs. The script leaves the user's own build steps out, so the other two do not come up.

## Sources

- **act 0.2.99:** [source](https://github.com/nektos/act/tree/v0.2.99), [security audit](https://github.com/nektos/act/blob/v0.2.99/SECURITY_AUDIT.md), [user guide](https://nektosact.com). The [guide's repository](https://github.com/nektos/act-docs) last changed on 2025-05-01 and is out of date in places, so the source was preferred.
- **act issues and pull requests:** [#1301](https://github.com/nektos/act/issues/1301), [#2392](https://github.com/nektos/act/issues/2392), [#2500](https://github.com/nektos/act/issues/2500), [#2666](https://github.com/nektos/act/issues/2666), [#6021](https://github.com/nektos/act/issues/6021), [#6114](https://github.com/nektos/act/issues/6114), [#6169](https://github.com/nektos/act/pull/6169), [#6174](https://github.com/nektos/act/pull/6174), [#6194](https://github.com/nektos/act/issues/6194), [#6261](https://github.com/nektos/act/pull/6261), [#6282](https://github.com/nektos/act/issues/6282), [#6288](https://github.com/nektos/act/issues/6288)
- **GitHub:** [contexts](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts), [events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows), [re-runs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs), [rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets), [secure use](https://docs.github.com/en/actions/reference/security/secure-use), [runner source 2.339.1](https://github.com/actions/runner/tree/v2.339.1), [runner images](https://github.com/actions/runner-images)
- **npm:** [trusted publishers](https://docs.npmjs.com/trusted-publishers), [provenance](https://docs.npmjs.com/generating-provenance-statements), [CLI OIDC source](https://github.com/npm/cli/blob/latest/lib/utils/oidc.js)
- **Docker:** [networking on Mac](https://docs.docker.com/desktop/features/networking/networking-how-tos/), [host networking](https://docs.docker.com/engine/network/drivers/host/), [settings](https://docs.docker.com/desktop/settings-and-maintenance/settings/)
- **Images:** [catthehacker/docker_images](https://github.com/catthehacker/docker_images)
