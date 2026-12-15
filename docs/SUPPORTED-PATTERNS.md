# Supported patterns

CloneToDemo only patches what it recognises. Everything else becomes a **pending adaptation** with a file, a line
and a suggestion. A template is:

- **supported** (exit 0) when every check below passes and nothing is pending;
- **partial** (exit 4) when a patch can be produced but some parts will not work offline;
- **unsupported** (exit 3) when a blocking item exists; `plan` refuses it.

## The schema a template must follow

| Area | Recognised | Blocking if missing |
| --- | --- | --- |
| Framework | `next` in `dependencies` or `devDependencies` | yes |
| Language | `tsconfig.json` at the root | yes (0.1 writes TypeScript) |
| Router | `app/` or `src/app/` (App Router) | yes |
| Email SDK | `resend` declared in package.json | yes, if no supported SDK |
| Email client | `const|let|var|export const <id>[: Type] = new <ResendImport>(<args>);` on one line, at module level, where `<ResendImport>` is the name imported from `resend` (aliases such as `import { Resend as ResendClient }` work) | yes |
| Email calls | `<id>.emails.send(...)` | no; other calls (`batch.send`, `domains.*`) are pending |
| Env template | `.env.example`, `.env.sample` or `.env.template` | no |
| Data store | an env var whose name ends in `DATA_FILE`, `DB_FILE` or `JSON_DB` (optionally `_PATH`) with a `.json` value | no; without it data is not reseeded |
| Scripts | a free `demo` script name | no; `demo:local` is used instead |
| Generated paths | `<lib>/clonetodemo/*`, `<app>/demo/mailbox`, `<app>/api/demo/mailbox`, `demo/*` must not exist | yes |

`<lib>` is the folder of the file that creates the Resend client: `lib/` in `examples/starter`,
`src/server/` in `test/fixtures/src-layout`. `<app>` is the App Router folder (`app/` or `src/app/`).

### Environment variables

Each variable in the env template is classified. The demo never reads the template's example values.

| Classification | Rule | Demo value |
| --- | --- | --- |
| `mail-provider-secret` | `RESEND_API_KEY`, or any variable passed to `new Resend(...)` | blanked (`''`) |
| `mail-sender` | `EMAIL_FROM`, `MAIL_FROM`, `RESEND_FROM*`, `*_FROM_EMAIL`, `FROM_EMAIL` | `CloneToDemo <demo@example.test>` |
| `app-url` | `APP_URL`, `BASE_URL`, `SITE_URL` (with optional `NEXT_PUBLIC_`), `NEXTAUTH_URL`, `AUTH_URL` | `http://127.0.0.1:<port>` |
| `local-secret` | `AUTH_SECRET`, `NEXTAUTH_SECRET`, `SESSION_SECRET`, `JWT_SECRET`, `COOKIE_SECRET` | 32 random bytes per start |
| `data-file` | see Data store above | `.demo/data.json` |
| `runtime` | `NODE_ENV`, `PORT`, `HOSTNAME`, `NEXT_TELEMETRY_DISABLED` | untouched |
| `unknown` | anything else | pending, with a hint when the prefix is known (Stripe, databases, OAuth, AI APIs, SMTP) |

### Credential files

`.env`, `.env.local`, `.env.*` (except the templates above), `*.pem`, `*.key`, `*.p12`, `credentials.json`,
`service-account*.json`, `.npmrc` and `.netrc` are listed by name and never opened, and `apply` does not copy them.

## Adding a new case

1. Put a minimal template under `test/fixtures/<name>/` with only synthetic data. `test/fixtures/src-layout/`
   is an example: `src/app`, `.env.sample`, an aliased import (`Resend as ResendClient`), a typed client
   (`export const mailer: ResendClient = new ResendClient(process.env.MAILER_KEY)`) and `TEAM_DB_FILE`.
2. Add expectations to `test/unit/inspect.test.ts` and `test/unit/plan.test.ts` (status, classifications, files).
3. Add an apply test in `test/integration/apply.test.ts` so `git apply --check` validates the patch.
4. If the case needs a new rule, change `src/inspect.ts` and document it in this file.

A new email provider needs three things: an entry in `EMAIL_PACKAGES` in `src/inspect.ts`, detection of its
client construction, and an adapter that writes the same JSON message format to `.demo/mailbox`.
