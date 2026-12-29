# 14: Actions and installer

**What to build:** A maintainer copies one workflow and gets the three-job release with a verified binary.

**Blocked by:** 11, 12, 13

**Status:** ready-for-agent

- [ ] Plan, publish and finalize actions have the inputs and outputs of section 12 and contain no rules
- [ ] The installer finds the release for the pinned ref, verifies checksum and attestation before the first run, and stops on any mismatch
- [ ] The installer is tested against the local server, including a tampered file
- [ ] No input is interpolated into a shell script
- [ ] The workflows in section 12 are shipped as examples
