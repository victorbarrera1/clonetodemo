# CloneToDemo

**Turn a Next.js + Resend template into a local demo with fictitious users and a test mailbox, as a patch you review before applying.**

[Español](README.es.md) · [Architecture](docs/ARCHITECTURE.md) · [Supported patterns](docs/SUPPORTED-PATTERNS.md) · [CLI reference](docs/CLI.md) · [Roadmap](docs/ROADMAP.md)

![clonetodemo demo in the terminal](docs/demo.gif)

A freshly cloned SaaS template rarely runs on its own: the invite flow calls Resend, Resend needs an API key, and
the first person who tries the demo either sees a 500 or ends up emailing real people. CloneToDemo reads the
template, finds where the email client is created, and writes a reviewable patch that adds `npm run demo`:
fictitious seed data that resets on every start, an in-process local mailbox, and a network guard that keeps the
demo offline. Production code paths stay as they were.

```
$ npm run demo
CloneToDemo demo: a Next.js invite app without email credentials, before and after the patch

0. Dependencies: already installed (cached)
1. Copy A, unpatched, offline, no RESEND_API_KEY: invite new.hire@example.test
   ✓ expected failure: POST /api/invitations → 500; server log: Missing API key. Pass it to the constructor `new Resend("re_123")`
2. Copy B, patched by CloneToDemo: clonetodemo apply examples/starter --into <copy>
   11 files changed or added; credential files not copied: 0
   ✓ data equals demo/seed.json
   ✓ mailbox empty after start
   ✓ POST /api/invitations answered 200
   ✓ GET /api/demo/mailbox lists the invitation
   ✓ .demo/mailbox holds the message file
   ✓ after restart the data equals demo/seed.json again
   ✓ after restart the earlier invitation is gone
   invitation for check.1797323660145@example.test stored as demo_1797323660375_3188506b
   blocked outgoing connections: registry.npmjs.org:443 (no real email can leave)
   first boot ready in 1.5 s; whole check in 3.4 s

Result: the failure without credentials and the working local demo were both detected.
```

That output is real ([docs/evidence/demo-output.txt](docs/evidence/demo-output.txt)). The blocked
`registry.npmjs.org` attempt is the version check of `next dev`; the app never needs it.

## Install

Requires Node.js 22.12 or newer and npm.

```bash
git clone https://github.com/victorbarrera1/clonetodemo.git
cd clonetodemo
npm ci
npm run build
npm link        # optional: puts `clonetodemo` and `clonetodemo-mcp` on your PATH
```

CloneToDemo is not published on npm yet. Its only runtime dependencies are the MCP SDK and zod.

## Usage

```bash
clonetodemo inspect ./examples/starter                  # what is supported, what is pending
clonetodemo plan ./examples/starter --out demo.patch     # the reviewable patch
clonetodemo apply ./examples/starter --into ../demo-copy --patch demo.patch
cd ../demo-copy && npm ci                                # the only step that downloads
npm run demo                                             # http://127.0.0.1:3000/demo/mailbox
clonetodemo check ../demo-copy                           # automated invite, mailbox and reset check
```

`inspect` on the bundled template:

```
Template: examples/starter
Status:   supported
Framework: Next.js 16.5.1 · typescript · router: app (app)
Email:    resend 6.45.0
  client  lib/email.ts:3  resend = new Resend(process.env.RESEND_API_KEY)
  sends   lib/email.ts:13  resend.emails.send
Env:      .env.example
  RESEND_API_KEY             mail-provider-secret
  EMAIL_FROM                 mail-sender
  APP_URL                    app-url
  DATA_FILE                  data-file
Data:     JSON file from DATA_FILE, reset from demo/seed.json on every start
Script:   npm run demo
```

The heart of the patch is one line in the template's own code; everything else is new files:

```diff
 import { Resend } from 'resend';
+import { createDemoAwareClient } from './clonetodemo/mail-adapter';

-const resend = new Resend(process.env.RESEND_API_KEY);
+const resend = createDemoAwareClient(() => new Resend(process.env.RESEND_API_KEY));
```

`createDemoAwareClient` returns the real client unless `CLONETODEMO_DEMO=1` **and** `NODE_ENV` is not
`production`; the mailbox module is only loaded in demo mode. The full patch for the example is in
[docs/evidence/starter-demo.patch](docs/evidence/starter-demo.patch).

Every command accepts `--json` and prints versioned JSON (`"schemaVersion": "1"`). Exit codes: `0` ok,
`1` check failed, `2` usage error, `3` unsupported template, `4` supported with pending adaptations,
`5` file system error. See [docs/CLI.md](docs/CLI.md).

### Templates that do not fit

`inspect` names what is missing instead of guessing:

```
$ clonetodemo inspect examples/partial-saas      # exit 4
Pending adaptations:
  - [pending] Stripe payments (stripe) needs a local substitute for an offline demo (package.json)
  - [pending] resend.batch.send() is not emulated by the local mailbox (only emails.send is) (lib/mail.ts:10)
  ...
$ clonetodemo inspect examples/nodemailer-app    # exit 3
  - [blocking] Only nodemailer is declared and it has no local adapter yet
```

## MCP server

`clonetodemo-mcp` is a local stdio server with two read-only tools, `inspect_template` and `plan_demo`,
backed by the same engine as the CLI. It logs to stderr only and writes no files.

| Client | Config file |
| --- | --- |
| Claude Code | [`examples/clients/claude-code/.mcp.json`](examples/clients/claude-code/.mcp.json) |
| OpenAI Codex | [`examples/clients/codex/.codex/config.toml`](examples/clients/codex/.codex/config.toml) |
| Cursor | [`examples/clients/cursor/.cursor/mcp.json`](examples/clients/cursor/.cursor/mcp.json) |
| Google Antigravity | [`examples/clients/antigravity/.agents/mcp_config.json`](examples/clients/antigravity/.agents/mcp_config.json) |

```json
{
  "mcpServers": {
    "clonetodemo": { "command": "node", "args": ["/absolute/path/to/clonetodemo/dist/mcp.js"] }
  }
}
```

Compatibility so far ([full record](examples/clients/README.md)): the protocol is verified with the official MCP SDK
client (`npm run test:mcp`). Claude Code 2.1.347 reads `.mcp.json` and lists the server, but a tool call from
inside Claude Code has not been run yet. Codex, Cursor and Antigravity are **not verified**.

## Why not an email catcher?

Mailpit, MailDev and resend-box are good at catching mail, but they are services: you run another process,
point the app at it with a fake key and a base URL override, and nothing resets your demo data. Vercel's
`emulate` (evaluated for this project, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)) emulates the Resend
API well, but it is a separate server on its own port and still 0.x. CloneToDemo instead:

- produces a **patch** you can read, commit or throw away; the template is never modified in place;
- runs the mailbox **in-process**, so `npm run demo` is one command with no Docker and no daemon;
- **resets** seed data and the mailbox on every start;
- **blocks** non-loopback connections during the demo and logs every attempt;
- leaves the **production path unchanged**, which a test proves with `next build` + `next start`.

## Limitation

Version 0.1 supports one pattern well: Next.js App Router, TypeScript, Resend created with `new Resend(...)` at
module level, `emails.send`, and a JSON-file data store named by an environment variable. Other providers
(Nodemailer, SendGrid, SES), `batch.send`, and SQL databases are reported as pending, not patched.

## Development

```bash
npm ci
npm run build
npm test            # unit + integration (57 tests)
npm run test:mcp    # MCP client over stdio (7 tests)
npm run test:e2e    # two clean copies with npm ci, plus the production check (3 tests, ~30 s)
npm run demo        # before/after demo, exits 0 only if both outcomes are detected
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Data in this repository is synthetic (`@example.test` addresses).

## License

MIT (proposed), © victorbarrera1. See [LICENSE](LICENSE).
