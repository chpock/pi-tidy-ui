# Project instructions

- **Live Occipital:** Get explicit approval to install the checkout helper or reload user Pi. Install only with `make build`; test in isolated trees. See [Make shortcuts](docs/testing/make.md).
- **Docs:** Update affected [technical docs](docs/README.md) and links in the same task. Report which docs changed or that none did.
- **Tests:** Before selecting checks, read [docs/testing.md](docs/testing.md) and follow its preparation, cadence and real-input requirements. Report failed or unrun required checks; skips do not pass.
- **Deslop:** If the `deslop` skill is available to you, follow it to scan the repository at the end of every task, before reporting completion.
  Fix any findings as part of the task, rerun the scan to verify the fixes, and summarize them in the completion report.
  If a fix requires an architectural decision or a material trade-off, pause for operator approval and explain the options and their consequences.
- **Commits:** Use Conventional Commits; mark breaks with `!` or `BREAKING CHANGE:`. Before every commit, follow the [changelog checklist](docs/releases.md#changelogs-and-release-notes). For internal/test-only changes, report why no entry is needed.

Subagents are optional for implementation.

## Pi compatibility review

Apply this procedure whenever the operator asks how one or more Pi releases affect pi-tidy-ui, regardless of wording. Use the full procedure unless the operator explicitly asks for a narrower check.

When the operator asks to check compatibility with a Pi version or version range:

1. **Pin scope.** Record the pi-tidy-ui source snapshot, exact Pi releases and their [resolved Pi package versions](docs/testing/prepare.md#requirements-and-commands).
2. **Review every release.** Compare each release with its predecessor, including the first release in a range. Account for all changes using release notes, tagged source diffs, package exports and resolved dependency changes. Record comparison refs and coverage gaps. Comparing only the endpoints misses changes reverted within the range.
3. **Trace impact.** Tie each finding to current pi-tidy-ui code. Separate confirmed incompatibilities from plausible regressions (including silent fallback) and opportunities to simplify code, improve speed or reduce RAM. Distinguish public APIs from [Pi internals](docs/host-integration.md#what-is-hooked-and-what-remains-native) and indirect dependency behavior. For new capabilities, identify the code they could replace and which supported Pi versions have them.
4. **Write a response plan.** For each finding, propose a change or explain why none is needed. Prioritize the changes and state their effect on older supported hosts. Specify [affected checks](docs/testing/selection.md#test-selection-and-cadence) on exact, isolated Pi versions and how to measure proposed speed or RAM gains.
5. **Report to the operator.** Summarize all findings, recommended actions and remaining gaps. Obtain separate authorization before implementing the plan.

Report separate conclusions on regressions and on opportunities to simplify code, improve speed, or reduce RAM. Consider capabilities available only on newer Pi versions: older hosts may keep the existing implementation. If no opportunity is worth pursuing, identify the relevant release changes and explain why they do not improve the current code.
