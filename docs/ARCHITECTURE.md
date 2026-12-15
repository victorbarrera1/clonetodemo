# Architecture

```
            ┌──────────── src/cli.ts ────────────┐   ┌──── src/mcp.ts (stdio) ────┐
            │ inspect · plan · apply · check     │   │ inspect_template · plan_demo│
            └───────┬───────────────┬────────────┘   └──────────────┬──────────────┘
                    │               │                               │
 src/fsutil.ts ─► src/inspect.ts ─► src/plan.ts ─► src/diff.ts      │  (same engine, read-only)
 (safe walk,       (report:         (templates.ts  (unified diff,   │
  no credentials)   supported,       generates      strict apply)   │
                    pending)         the files)                     │
                                         │                          │
                                  src/apply.ts (disposable copy) ◄──┘ CLI only
                                         │
                                  src/check.ts + src/proc.ts (boot twice, invite, reset)
                                         │
                                  src/demo.ts (npm run demo: before / after)
```

## Engine

- **fsutil** walks the template without following symlinks, skips `node_modules`, `.next`, `.git` and build
  output, and records credential files by name without opening them. `readTextFile` refuses them outright.
- **inspect** is static: it parses `package.json`, the env template and source files with regular expressions.
  No code from the template runs. It returns an `InspectReport` (schema 1) with a status and pending items.
- **templates** produce the generated files as strings. **plan** combines them with two edits to existing files
  (the client line and `package.json` scripts) and `.gitignore`, and renders a git-compatible unified diff with
  a `#` preamble.
- **diff** renders and parses unified diffs (LCS, up to 4000 lines per file) and applies them with exact context.
  `applyPatchToDirectory` validates every file before writing any.
- **apply** copies the template into a new, empty directory and applies the patch there. The template is never
  written to.
- **check** and **proc** start the patched copy in its own process group, poll for readiness, exercise the invite
  flow over HTTP and stop the whole group (SIGTERM, then SIGKILL).

## What the patch adds to a template

| File | Role |
| --- | --- |
| `lib/clonetodemo/mail-adapter.ts` | `createDemoAwareClient(factory)`: real client unless `CLONETODEMO_DEMO=1` and `NODE_ENV !== 'production'`. The mailbox module is loaded with a dynamic `import()` only in demo mode. |
| `lib/clonetodemo/local-mailbox.ts` | One JSON file per message in `CLONETODEMO_MAILBOX_DIR`. Throws outside demo mode. |
| `app/demo/mailbox/page.tsx`, `app/api/demo/mailbox/route.ts` | Mailbox page and JSON. Both answer 404 outside demo mode. |
| `demo/run.mjs` | Resets `.demo/` from `demo/seed.json`, blanks provider secrets, sets demo values, preloads the guard and starts `next dev` on 127.0.0.1. Forwards SIGINT/SIGTERM. |
| `demo/offline-guard.cjs` | Preloaded with `NODE_OPTIONS=--require`. Patches `net.Socket.prototype.connect`: loopback and unix sockets pass, everything else fails with `ECONNREFUSED` and is logged to `.demo/network.log`. |
| `demo/seed.json` | Fictitious team and users (`@example.test`). |

### Keeping production safe

Three independent guards, each covered by a test:

1. `isDemoMailEnabled()` is false when `NODE_ENV=production`, whatever `CLONETODEMO_DEMO` says
   (`test/integration/generated-code.test.ts`).
2. The mailbox module refuses to write outside demo mode, even if imported directly.
3. `next build` + `next start` with `CLONETODEMO_DEMO=1` sends through the real Resend client (pointed at a local
   stand-in with `RESEND_BASE_URL`), `/demo/mailbox` and `/api/demo/mailbox` answer 404, and no mailbox folder
   is created (`test/e2e/acceptance.test.ts`).

### Install versus run

Downloads happen only in `npm ci`. `clonetodemo check --install` times it separately. During the demo the guard
blocks every non-loopback connection; the only attempt seen with Next.js 16.5.1 is its version check to
`registry.npmjs.org:443`, which is blocked and logged.

## Decisions

### Vercel `emulate` versus an in-process adapter

Evaluated on 2026-12-15 with `emulate@0.15.0` (npm, Apache-2.0; dependencies `yaml`, `commander`, `picocolors`;
no `engines` field). `npx emulate --service resend --port 4321` started on Node 22.23.5 and `POST /emails`
returned `{"id":"c9ca0578-…"}`. It works, and the Resend SDK can reach it through `RESEND_BASE_URL`.

CloneToDemo 0.1 still uses an in-process adapter because:

- emulate is a second process on a second port that `npm run demo` would have to start, wait for and stop;
- the app would need a dummy key plus a base URL override, which keeps the real client path active in the demo;
- it is a 0.x release, so its CLI and API can change;
- a local mailbox is about 100 lines with no dependency and is trivial to inspect.

Emulate stays on the [roadmap](ROADMAP.md) as an optional backend for templates that call more of the Resend API.

### Static inspection, patch output

Running the template to discover its email setup would need its dependencies and possibly its secrets. Reading
the source does not. Producing a patch instead of editing files lets the user review, commit or discard the
change, and lets CI check it with `git apply --check`.

## Alternatives studied

| Project | What it does | Gap CloneToDemo fills |
| --- | --- | --- |
| Mailpit, MailDev | SMTP catchers with a web UI | Separate service; Resend's HTTP API is not SMTP; no data reset |
| resend-box (0.5.1), resendev | Local Resend API mocks | Separate process, base URL override, no seed data or network guard |
| Vercel `emulate` (0.15.0) | Emulates several provider APIs, including Resend | Same as above; evaluated in detail |
| OnboardCI (alpha, Go) | Runs README commands in Docker to check onboarding | Checks setup instructions; does not make a template runnable offline |

The `nextjs/saas-starter` repository could not be read from this environment, so it was not compared directly.
