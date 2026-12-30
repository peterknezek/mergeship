# Security

mergeship runs in jobs that can publish packages and write to repositories. Please report security problems privately, so that they can be fixed before others know about them.

## Report a problem

Use [private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability) on GitHub:

1. Open the **Security** tab of this repository.
2. Choose **Report a vulnerability**.
3. Say what an attacker can do, and how to reproduce it. Add the version of mergeship.

Do not open a public issue or pull request for it. Do not put real tokens in the report.

If there is no such button, private reporting is not turned on yet. Then open an issue that only asks for it, without any details.

## What to expect

Volunteers maintain mergeship in their free time. There is no promised response time, for an answer or for a fix. If a problem affects you now, do not wait: stop using the affected part.

## Supported versions

mergeship is not released yet. Until then, only the newest commit on `main` gets fixes. After the first release, this will be the newest version.

## What counts

Please report, for example:

- Text from a commit, a pull request or a plan that is run as code, or that changes another output of a job
- A token that shows up in a log, a plan, the notes or a comment
- A binary that the actions run although its checksum or its attestation is wrong
- A way to publish or tag another commit than the planned one
- A pull request from a fork that gets a secret or starts a release

These are known limits, and not problems to report:

- Your build and its dependencies run in the job that can publish. They can misuse that permission. They cannot write to the repository.
- The notes command is not in a sandbox. It runs in the plan job with that job's permissions.
- `bunx mergeship`, and running from source, start Bun in the current folder. Bun reads `.env` and `bunfig.toml` there first, so a `preload` of the project runs before mergeship does. The binaries, which the actions use, ignore both files. A binary that reads one of them is a problem to report.
- On a self-hosted runner without the GitHub CLI, only the checksum is checked, unless you set `require-attestation`.

The [security model](doc/mergeship%20implementation%20guide.md#15-security-model) has the details.
