# Roadmap

## 0.1.0 (this release)

- Next.js App Router + TypeScript + Resend (`emails.send`) + JSON-file data store.
- CLI: `inspect`, `plan`, `apply`, `check`. MCP: `inspect_template`, `plan_demo`.
- Offline guard, seed reset on every start, production path unchanged.

## Next

1. `resend.batch.send()` in the local mailbox (first contributor task).
2. Nodemailer adapter: catch `sendMail` and write the same mailbox format.
3. Optional `--backend emulate`: start Vercel `emulate` instead of the in-process mailbox, for templates that use
   more of the Resend API.
4. SQLite seed and reset for templates that use Drizzle or Prisma with SQLite.
5. `check` against other routes: a configurable sequence of HTTP steps instead of one invite request.
6. Publish to npm as `clonetodemo` with provenance, and a GitHub Action that runs `clonetodemo plan` on pull
   requests to keep a template's demo patch applying cleanly.
7. Record a tool call in Claude Code, Codex, Cursor and Antigravity and move them to "verified".

## Not planned

- Sending real email from the demo, or proxying to a provider.
- Editing a template in place.
