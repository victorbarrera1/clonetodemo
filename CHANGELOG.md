# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-15

### Added

- `clonetodemo inspect`: static inspection of Next.js templates (framework, App Router, TypeScript, Resend client
  sites, `emails.send` calls, env template classification, JSON data store). Credential files are listed by name and
  never opened. Status `supported`, `partial` or `unsupported` with pending adaptations.
- `clonetodemo plan`: reviewable unified diff, compatible with `git apply`, that adds `npm run demo`,
  `npm run demo:reset`, a demo-aware mail adapter, a file-based local mailbox, mailbox page and JSON route, seed data
  and an offline network guard.
- `clonetodemo apply`: applies the patch only in a new, empty copy; credential files are not copied.
- `clonetodemo check`: two boots of a patched copy, a fictitious invitation verified over HTTP and on disk, and a
  restart that restores the seed with an empty mailbox. Optional timed `npm ci`.
- MCP stdio server `clonetodemo-mcp` with `inspect_template` and `plan_demo`.
- `npm run demo`: unpatched copy fails without an API key, patched copy works offline; exits 0 only when both are seen.
- Example templates (`starter`, `partial-saas`, `nodemailer-app`), client configs for Claude Code, Codex, Cursor and
  Antigravity, CI workflow, documentation in English and Spanish.

[0.1.0]: https://github.com/victorbarrera1/clonetodemo/releases/tag/v0.1.0
