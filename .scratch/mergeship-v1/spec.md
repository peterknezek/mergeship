# mergeship version 1

Status: ready-for-agent

Terms are used as defined in `GLOSSARY.md`. The implementation guide holds the full detail (exact flags, messages, tables and formats); this spec says what must be built and how it is accepted. Where the two differ on testing, this spec wins; see Testing Decisions.

## Problem Statement

A maintainer of an npm package wants every merge to release the right version without manual work. Existing tools that do this write the git tag before publishing. When the publish then fails, for example because an npm token expired, the repository claims a version that nobody can install, and the maintainer has to delete tags or skip a version to recover.

Those tools also tend to run the build inside the release process, so dependency code runs next to permissions that can write to the repository. Customising the release notes means learning a plugin system.

## Solution

mergeship splits a release into three jobs. Plan decides the version and notes without changing anything. The maintainer's own job builds and publishes the package. Finalize then records the release in the repository with a release tag and a GitHub release.

A release exists once it is published. A failure at any point leaves a state that a re-run or the next merge completes, with no manual cleanup. The one exception is a project's first release, where a failed finalize must be re-run by hand.

Setup is one workflow file copied from the README, with no config file. Version 1 supports one package per repository, on GitHub, GitHub Actions and npm.

## User Stories

### Deciding the version

1. As a maintainer, I want a merge to the release branch to release automatically, so that I never cut a release by hand.
2. As a maintainer, I want the version computed from Conventional Commits, so that the version reflects what changed.
3. As a maintainer, I want merges without a releasable commit to finish successfully without a release, so that a docs change does not turn the pipeline red.
4. As a maintainer, I want to be told which commits led to no release, so that I can spot a badly written commit message.
5. As a maintainer, I want any breaking change to give a major version whatever its commit type, so that users can trust version numbers.
6. As a maintainer, I want a non-conventional commit without a breaking change to be reported and ignored, so that one malformed message does not stop a release.
7. As a maintainer, I want a commit and its revert to cancel out when neither has been released, so that the version and notes describe only what ships.
8. As a maintainer, I want reverts made with GitHub's revert button to be recognised, so that squash-merged reverts work too.
9. As a maintainer, I want a revert of a revert to restore the original commit, so that a change that is back in the code is released.
10. As a maintainer, I want to leave a commit out of the bump and notes with a marker in its header, so that an unimportant fix does not trigger a release.
11. As a package user, I want a breaking change to be announced even if its author marked it to be skipped, so that a patch never breaks my project silently.
12. As a maintainer, I want a skip marker inside a squash body to be ignored, so that one listed commit does not silence the whole pull request.
13. As a maintainer, I want the first release to be `1.0.0`, so that starting needs no decision.
14. As a maintainer migrating from semantic-release, I want the same versions as before apart from documented differences, so that switching does not surprise my users.
15. As a maintainer, I want a backported or unrelated tag to be ignored when finding the last release, so that the next version follows this branch's history.
16. As a maintainer, I want the next version to count from the last release even if it was never tagged, so that a failed finalize does not cause a version clash.

### Planning

17. As a maintainer, I want planning to change nothing, so that it is safe to run anywhere, including on pull requests.
18. As a maintainer, I want problems found in planning, before the build, so that I do not wait for a failure that was predictable.
19. As a maintainer, I want a clear message when the checkout is shallow, so that I know to fetch full history.
20. As a maintainer, I want to be told if a version is already taken by unrelated history, so that I can investigate a deleted tag.
21. As a maintainer, I want an expired token detected early when I pass one to plan, so that I can renew it before building.
22. As a maintainer, I want the build, publish and tag to use the same commit, so that a merge during the run cannot leak into the release.
23. As a maintainer, I want planning to continue when pull request data is unavailable, so that a GitHub hiccup does not block a release.
24. As a script author, I want the plan as a versioned, documented file, so that I can build on it safely.

### Release notes

25. As a maintainer, I want useful grouped notes with no setup, so that I get value on the first release.
26. As a package user, I want breaking changes listed first with their explanation, so that I know what to do before upgrading.
27. As a contributor, I want to be credited when my login is known, so that my work is visible.
28. As a maintainer, I want to replace the notes with any command, including an AI agent, so that I am not limited to a template.
29. As a maintainer, I want a failing, slow or invalid notes command to fall back to default notes, so that a provider outage never blocks a release.
30. As a maintainer, I want the notes command to be unable to change the plan or attach files, so that a misled agent can only affect text.
31. As a GitHub user, I want mentions in command-written notes neutralised unless I am an author, so that I am not pinged by accident.

### Publishing

32. As a maintainer, I want to keep my own install, test and build steps, so that mergeship does not dictate how I build.
33. As a maintainer, I want one optional command that stamps and publishes, so that I do not write that glue myself.
34. As a maintainer, I want the stamped version never committed, so that my release branch stays free of release commits.
35. As a maintainer, I want trusted publishing supported, so that I store no long-lived npm token.
36. As a maintainer, I want to use a token instead when I must, so that I am not blocked by my npm setup.
37. As a maintainer, I want my identity checked before anything changes, so that a rejected login leaves no trace.
38. As a maintainer, I want re-running a publish that already succeeded to succeed, so that an ambiguous failure is easy to resolve.
39. As a package user, I want an old pipeline to be unable to publish below the newest version, so that `latest` never moves backwards.
40. As a maintainer of a project that is not on a registry, I want tags and GitHub releases without publishing, so that I can use the same tool.

### Finalizing and healing

41. As a maintainer, I want the tag created only after the registry confirms the version, so that a tag always means an installable package.
42. As a maintainer, I want finalize to refuse if the published version came from another commit, so that the tag never points at the wrong source.
43. As a maintainer, I want finalize to refuse a commit that is no longer on the release branch, so that a force push does not produce a misleading tag.
44. As a maintainer, I want an existing tag never moved or deleted, so that a wrong tag gets a human decision.
45. As a maintainer, I want finalize to be safe to run again after any partial failure, so that recovery is one click.
46. As a maintainer, I want notes I edited on GitHub left alone, so that a re-run does not overwrite my work.
47. As a maintainer, I want every unfinalized release healed on the next run, even with nothing new to release, so that I need not notice the failure.
48. As a maintainer adopting mergeship, I want my old hand-published versions left untagged, so that adoption does not rewrite my history.

### Previews

49. As a contributor, I want each pull request to show the version it would release, so that I can fix the title before merging.
50. As a contributor from a fork, I want the preview in the job summary, so that it works with a read-only token.
51. As a reviewer, I want one preview comment that is updated in place, so that the conversation stays readable.
52. As a maintainer, I want previews to run without secrets or my notes command, so that untrusted pull requests are safe.

### Using the tool

53. As a maintainer, I want to set up releases by copying one workflow, so that adoption takes minutes.
54. As a maintainer, I want unknown config keys rejected with a suggestion, so that a typo does not go unnoticed.
55. As a maintainer, I want every error to say what happened, what state was left and what to do next, so that I can recover without reading the source.
56. As a script author, I want documented exit codes and machine-readable output, so that I can automate around the tool.
57. As a maintainer, I want to try planning on my laptop, so that I can evaluate the tool without changing my repository.
58. As a user of another CI system, I want everything the actions do available from the CLI, so that I am not tied to GitHub Actions.

### Security and distribution

59. As a maintainer, I want the job that builds my code to be unable to write to the repository, so that a malicious dependency cannot create tags.
60. As a maintainer, I want the job that writes tags never to run project code, so that repository access stays isolated.
61. As a maintainer, I want the binary verified before it first runs, so that a tampered download stops the job.
62. As a maintainer, I want the action to run exactly the version I pinned, so that updates happen only when I choose.
63. As a maintainer, I want secrets kept out of logs and the plan, so that artifacts are safe to share.
64. As a maintainer, I want the tool to send no telemetry, so that I can use it in private projects.
65. As a mergeship maintainer, I want mergeship to release itself with the workflow it recommends, so that the setup is proven continuously.

## Implementation Decisions

### Structure

- The code has a pure core, thin adapters for all input and output, commands that connect them, a CLI, and composite actions that only install the binary and call the CLI.
- The core holds every rule: commit parsing, bumps, version arithmetic, finding the last release, choosing what to heal, notes and building the plan. It never reads files, environment, network or clock.
- There are no runtime npm dependencies. Git is called through its binary, and GitHub and npm reads use plain HTTP. Publishing calls the package manager.
- The addresses of the GitHub API and the registry come from the environment variables those platforms already define. This serves the tests and needs no mergeship-specific option.

### Last release and out-of-date plans (ADR 0001)

- The last release is the highest version found among release tags in the planned SHA's history and stable registry versions built from a commit in that history.
- A release tag counts even if its version is not on the registry, so that migrated projects keep their versions.
- With no last release, the next version is `1.0.0`.
- A plan is out of date once any higher stable version is on the registry. Plan and publish both refuse it. Publish first checks whether its own version is already published from the same commit, and succeeds if so.

### Commits

- Revert pairs are removed first, from the newest revert to the oldest, and skipped commits second.
- Reverts match by SHA when it is given, otherwise by exact header. GitHub's added pull request number and any skip marker are disregarded in the match.
- The skip marker counts only in the header and is ignored, with a warning, on a breaking change.
- A breaking change footer counts in any letter case, as a `* ` bullet, and in a commit that is not conventional.

### Plan

- The plan is a public, versioned contract. Adding a field is a minor change; removing or renaming one needs a new schema version and a major release.
- It carries a list of releases to heal, oldest first. Each entry has a version, tag, SHA and default notes, because finalize has no checkout to build them from.
- The `released` output means that the plan contains a release, not that the release exists yet.
- The notes command receives a copy of the plan. The real plan is written after the command exits.

### Finalize and healing

- Finalize checks the release branch, heals, confirms the publish, creates the tag, then creates the GitHub release. It writes through the GitHub API and needs no checkout.
- A release needs healing if its tag or GitHub release is missing and it is higher than the highest finalized release. With no finalized release, nothing is healed.
- If releases to heal cannot be looked for, plan stops when a new release is due, because no later run would heal the older ones. With nothing new to release, it warns and leaves healing to a later run.
- The standard workflow runs finalize after a successful publish, or when there is nothing to publish and something to heal. It never runs after a failed or cancelled publish.

### Interface

- Commands: plan, stamp, publish, finalize, version and help. No command performs the whole release.
- Exit codes: 0 success, including no release; 1 internal error; 2 usage or configuration; 3 preflight; 4 remote failure; 5 refused to protect an invariant.
- Flags win over environment, which wins over the config file, which wins over defaults. The config file is optional and never runs code.
- Tokens are accepted only through the environment, never as flags.

### Distribution

- mergeship ships as compiled binaries for Linux and macOS (x64 and arm64) and Windows (x64), composite actions, and an npm package that runs with Bun.
- The installer finds the release belonging to the pinned ref and verifies the checksum, and the build attestation where the tooling is available, before the first run.
- The installer uses the same configurable GitHub API address as the CLI, so it can be tested against the local server.
- The default binary is compiled ahead of time and trimmed. Both features are experimental in Bun 1.5.0, so a plain compiled build is kept as a fallback for the whole release. The default needs a runner of each target's own platform.
- No binary may load `.env` or `bunfig.toml` from the folder it runs in. The fallback build does so unless two build flags turn it off, which would let a project's files run code inside mergeship.

## Testing Decisions

A good test drives the tool the way a user or CI job does and checks what can be seen from outside: exit code, output, files written, and requests received by GitHub and the registry. It does not check which internal functions were called.

There are two seams:

1. **The CLI (main seam).** Tests run the real command against a temporary git repository and a local server standing in for GitHub and npm. The server records every write and can return errors, timeouts and rate limits.
   - Every row of the guide's idempotency and failure tables is one test, except where a row needs a real platform.
   - Both must be asserted for a refusal: the exit code, and that no write was received.
   - The notes command is tested with real child processes, including timeouts and invalid output.
   - Real git is needed for ancestry, shallow clones, merge commits and a 5,000-commit repository planned in under 2 seconds.
   - The same suite runs unchanged against each compiled binary before release. It includes a check that a project's `.env` and `bunfig.toml` are ignored.
   - The local server can also be started on its own and reached from a container.
2. **The core functions.** Table-driven tests with plain data cover parsing, bumps, versions, the last release, healing selection and default notes. This includes the examples in the guide and the compatibility suite generated from semantic-release. Deliberate differences are listed separately with both expected versions. Core has 100% line and branch coverage.

This replaces the guide's separate "command" level with in-memory fakes. Adapters therefore need only their real implementation.

On top of the seams, a sandbox repository and a throwaway npm package serve as the final acceptance check, because only they prove real permissions and trusted publishing. The scenarios are: a normal release; no release; a broken publish identity that is fixed and re-run; and an interrupted finalize that is healed by the next run.

Every workflow and action file is linted with `actionlint` in CI.

Running the actions locally with `act` is an optional debugging aid, not a seam. A passing local run never counts as acceptance, because it cannot show permissions, concurrency, protected tags or trusted publishing. It must go through a script that passes an empty GitHub token and uses a throwaway repository, since `act` otherwise picks up the developer's real token. See `docs/research/running-github-actions-locally.md`.

There is no prior art in the repository, which has no code yet. The first tests at each seam set the pattern for the rest.

## Out of Scope

- Monorepos and releasing several packages.
- Hosts other than GitHub and registries other than npm.
- Pre-release channels and maintenance branches.
- A standing release pull request, a changelog file, or any commit to the release branch.
- Forcing a version by hand, or custom bump rules.
- Attaching files to the GitHub release.
- The draft marker, which is planned after `1.0.0`.
- Reviewing or approving notes before they are public.
- Linting commit messages or pull request titles.
- Building or testing the user's project.
- Running the npm package without Bun.

## Further Notes

### Blocking question

Does the npm registry reliably store and return the commit a version was built from (`gitHead`), for each supported package manager? Finding the last release, confirming a publish and healing all depend on it. The fallback is the source commit in the provenance attestation. Core rules can be built before this is answered; plan, publish and finalize should not be.

### Other questions, by the work they affect

- **Core:** how semantic-release treats `!`, reverts, uppercase types and skip markers.
- **Finalize:** whether the default workflow token can create protected tags, and whether tags are lightweight or annotated.
- **Publish:** which package managers support trusted publishing and provenance.
- **Notes command:** GitHub's exact limit on the length of release notes.
- **Actions and binaries:** finding the release from the action's ref, attestation tooling on each runner, whether the ahead-of-time build works on Intel macOS and Windows, a hosted runner for every target, the minimum Bun version, and the path of the actions.
- **Before any public release:** registering `mergeship` on npm. The name, the MIT license and the action path are decided.

### Suggested order

Core, plan, finalize, publish, actions and binaries, first adoption (mocks-to-msw, then mergeship itself), notes command and preview, then `1.0.0`. The notes command comes after first adoption on purpose, so that default notes and the release path are proven first.
