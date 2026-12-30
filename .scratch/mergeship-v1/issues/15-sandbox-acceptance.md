# 15: Sandbox acceptance

**What to build:** The four scenarios in the spec pass on real GitHub and npm.

**Blocked by:** 04, 14

**Status:** needs-user: GitHub and npm accounts

- [ ] A normal release, no release, a broken identity fixed and re-run, and an interrupted finalize healed by the next run
- [ ] The default token can create protected tags, or the setup needed is documented

## Comments

The maintainer named https://github.com/peterknezek/test-repository-with-test-npm-package as the sandbox on 2026-12-30. It is public and holds only a license. `peterknezek/mergeship` is private, and a public repository cannot use actions of a private one. So mergeship must be public first. The scenarios can then run before its first release, with a workflow that checks out mergeship and runs the commands from source. The actions themselves need a release with binaries to download, so they are tried after 16. The npm package of the sandbox must exist before it can have a trusted publisher.
