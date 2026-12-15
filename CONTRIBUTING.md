# Contributing

Thanks for helping. CloneToDemo is small on purpose: one engine, a CLI and an MCP server on top of it.

## Setup

```bash
nvm use            # Node 22.12+ (.nvmrc)
npm ci
npm run build
npm test           # unit + integration
npm run test:mcp   # MCP client over stdio
npm run test:e2e   # needs network for npm ci in two copies (~30 s)
npm run demo
```

## Ground rules

- Synthetic data only. Use `@example.test` addresses and names such as "Ada Demo". Never commit real keys,
  `.env` files or customer data.
- The engine must not open credential files. If you add a reader, go through `readTextFile` in `src/fsutil.ts`.
- Generated code must keep the production path unchanged. Any change to `src/templates.ts` needs a test in
  `test/integration/generated-code.test.ts` or `test/e2e/acceptance.test.ts`.
- The MCP server writes only protocol messages to stdout. Log with `console.error` or the `log` helper.
- JSON output is versioned. Adding a field is fine; renaming or removing one needs a new `schemaVersion`.

## Branches and commits

- Work on `feature/<topic>` branches created from `develop`; merge with `git merge --no-ff`.
- Releases go through `release/<version>` into `main`, are tagged `v<version>`, and are merged back into `develop`.
- One topic per commit, message as `type(scope): description` (`feat`, `fix`, `docs`, `test`, `chore`,
  `refactor`). Code, its tests, docs and formatting changes go in separate commits.

## Adding a supported pattern

Follow [docs/SUPPORTED-PATTERNS.md](docs/SUPPORTED-PATTERNS.md#adding-a-new-case): a fixture under
`test/fixtures/`, inspector and plan expectations, and an apply test with `git apply --check`.

## Good first task

`resend.batch.send()` is reported as pending today. Teach the generated adapter to store one mailbox message per
item of the batch, add the call to `examples/partial-saas`, and extend `test/integration/generated-code.test.ts`.

## Reporting a problem

Open an issue with the output of `clonetodemo inspect <template> --json` (remove anything private) and your
Node.js and npm versions.
