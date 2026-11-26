# Changelog

Notable repo-level changes that are not tied to a release. Newest first.

## Unreleased

### Tooling
- Adopted the `modern-web-guidance` agent skill for `client/` work (#1121), **pin-only**.
  - Source: `GoogleChrome/modern-web-guidance` @ `2b4aa13a72dd47cd135b06ce5abfccd92e19b24f`
    (pinned in `skills-lock.json`); CLI `modern-web-guidance@1.0.2`; skill version `2026_11_16-268fb9ea`.
  - Only `SKILL.md` is committed (`.agents/skills/modern-web-guidance/`, symlinked into `.claude/skills/`). The guides are fetched on demand
    by the pinned `npx -y modern-web-guidance@latest ... --skill-version 2026_11_16-268fb9ea`, not vendored (nothing reads them; avoids drift).
    `guides/` is git-ignored so a re-install does not re-vendor them.
  - Baseline target: **Baseline Widely available** (see `AGENTS.md`). `volatile-features` and `origin-trials` are not enabled.
  - Telemetry: the tool reports anonymous usage; set `DISABLE_TELEMETRY=1` in your shell to opt out.
