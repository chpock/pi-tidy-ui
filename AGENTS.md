# Project instructions

- **Live Occipital:** Get explicit approval to install the checkout helper or reload user Pi. Install only with `make build`; test in isolated trees. See [Make shortcuts](docs/testing/make.md).
- **Docs:** Update affected [technical docs](docs/README.md) and links in the same task. Report which docs changed or that none did.
- **Tests:** Before selecting checks, read [docs/testing.md](docs/testing.md) and follow its preparation, cadence and real-input requirements.
  Use [Make targets](docs/testing/make.md) when they cover the check.
  Set the Bash tool's [timeout for the whole run](docs/testing/containment.md); investigate timeouts before retrying.
  Report failed or unrun required checks; skips do not pass.
- **Deslop:** If the `deslop` skill is available to you, follow it to scan the repository at the end of every task, before reporting completion.
  Fix any findings as part of the task, rerun the scan to verify the fixes, and summarize them in the completion report.
  If a fix requires an architectural decision or a material trade-off, pause for operator approval and explain the options and their consequences.
- **Commits:** Use Conventional Commits; mark breaks with `!` or `BREAKING CHANGE:`. Before every commit, follow the [changelog checklist](docs/releases.md#changelogs-and-release-notes). For internal/test-only changes, report why no entry is needed.

Subagents are optional for implementation.

## Pi compatibility review

For Pi compatibility checks or questions about how Pi releases affect pi-tidy-ui, read and follow the [Pi compatibility workflow](docs/testing/pi-compatibility.md).
Review each release for regressions and opportunities beyond nightly coverage unless the operator explicitly narrows the request.
