# 20-second demo script

Goal: from a clean copy with no API keys to the first invitation visible in the local mailbox.
Measured on Linux with dependencies already installed: the first boot is ready in about 1.5 s and the full
`clonetodemo check` takes about 3.4 s ([evidence](evidence/demo-output.txt)).

| Time | Screen | Voice-over / caption |
| --- | --- | --- |
| 0–3 s | Terminal: `clonetodemo inspect examples/starter` shows `Status: supported` and `lib/email.ts:3` | "A Next.js template that sends invites with Resend. No API key here." |
| 3–6 s | `clonetodemo plan examples/starter --out demo.patch`, then `head` of the patch showing the one-line change in `lib/email.ts` | "CloneToDemo writes a patch you can review." |
| 6–9 s | `clonetodemo apply examples/starter --into /tmp/demo-copy --patch demo.patch` then `cd /tmp/demo-copy` (node_modules prepared before recording) | "Applied to a throwaway copy. The template is untouched." |
| 9–12 s | `npm run demo` prints the app and mailbox URLs | "One command. No keys, no Docker, no network." |
| 12–16 s | Browser: type `new.hire@example.test`, click **Send invitation** | "Invite a fictitious user." |
| 16–20 s | Browser: `http://127.0.0.1:3000/demo/mailbox` shows "Ada Demo invited you to Demo Team" | "It lands in the local mailbox. Restart, and the data is back to the seed." |

Recording notes: run `npm ci` in the copy before recording (that is the only network step), use a terminal font
of at least 16 px, and hide the browser bookmarks bar.
