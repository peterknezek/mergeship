# 14: Actions and installer

**What to build:** A maintainer copies one workflow and gets the three-job release with a verified binary.

**Blocked by:** 11, 12, 13

**Status:** done

- [x] Plan, publish and finalize actions have the inputs and outputs of section 12 and contain no rules
- [x] The installer finds the release for the pinned ref, verifies checksum and attestation before the first run, and stops on any mismatch
- [x] The installer is tested against the local server, including a tampered file
- [x] No input is interpolated into a shell script
- [x] The workflows in section 12 are shipped as examples

## Comments

Ticket 16 must match what the installer accepts (constants at the top of `action/install.sh`):

- The release workflow is `.github/workflows/release.yml`, runs on `main` for the commit it releases, attests each binary itself (not in a reusable workflow) and uses GitHub's runners.
- The release has `mergeship-<version>-<target>` for each target and one `checksums.txt`. Between finalize and the upload, `@vX.Y.Z` and the commit SHA stop with "has no file". So `v1` may move only after the upload.
- A healed release of mergeship has no assets until somebody adds them, and they must come from a run for that commit.
- Its own workflow cannot use `./action/plan`: by local path an action does not know its version, and stops.

For ticket 04:

- To move the actions, move the folder `action`: each action finds `install.sh` and `flags.sh` next to its own folder. The name `peterknezek/mergeship` is only in the examples, the guide and the tests. The installer takes the repository from `uses:`.

For the maintainer:

- **Inputs have no defaults of their own** where `mergeship.toml` has a key. Otherwise a default would win over the file. The tables in section 12 say so now.
- **Without `gh`, a runner of GitHub stops**, also in a container job. Only a self-hosted runner warns and goes on. `require-attestation` is a new input of every action.
- A changed file in the tool cache stops the job. It is not downloaded again, so somebody has to delete it.
- `uses:` must have the capital letters of the repository as on GitHub, or the attestation is refused.
- The default branch comes from the file in `GITHUB_EVENT_PATH`, for previews too. GitHub is asked only if that file does not name it. Section 13 of the guide does not list the variable yet.
- In the publish job, the user's build runs before the installer and could replace `curl` or `gh`. The installer cannot protect that job from its own build.
- The examples use `actions/checkout@v7`, as our CI does, instead of `v4`.

How it was tested:

- `test/action/running.ts` runs the steps of the actions and the example workflows with bash against the local server. It imitates the artifact actions, the expressions and `gh`. On macOS with bash 3.2, and in a Linux container with bash 5.2 (without npm, so without the two workflow tests that publish).
- `gh` 2.103.3 itself was tried by hand, without a login, on a release of `cli/cli`: it accepts the right values and refuses a wrong commit, workflow, branch or repository, and a changed file.
- `actionlint` 1.7.12 and `shellcheck` 0.11.0, from a temporary folder: no errors in the workflows, examples, actions and scripts. For the actions, `scripts/action-workflows.ts` puts their steps into a workflow, because `actionlint` alone reads only the metadata of an action. It cannot check the inputs of actions that are pinned by SHA.
- **Windows is written for but not run.** CI runs the new tests there.

For the sandbox (15):

- That the `GITHUB_TOKEN` of another repository may read mergeship's tags and attestations.
- Uploading and downloading the plan with the real artifact actions, also after "Re-run failed jobs".
