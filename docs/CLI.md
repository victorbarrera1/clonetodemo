# CLI reference

```
clonetodemo inspect <template> [--json]
clonetodemo plan <template> [--out demo.patch] [--json]
clonetodemo apply <template> --into <new-dir> [--patch demo.patch] [--json]
clonetodemo check <patched-copy> [--install] [--invite-path /api/invitations] [--invite-field email] [--json]
clonetodemo --help | --version
```

`--format json` is the same as `--json`.

## Commands

**inspect** reads `package.json`, the env template and the source files (up to 5000, skipping `node_modules`,
`.next`, `.git`, build output). Output: status, framework, router, email client sites, env classification,
data store, script name, skipped credential files, detected patterns and pending adaptations.

**plan** builds the patch. Without `--out` the patch goes to stdout and the summary to stderr, so
`clonetodemo plan dir > demo.patch` works. The patch starts with `#` comment lines (ignored by `git apply`)
that list the files and pending items. With `--json` and `--out`, JSON carries `patchFile` instead of `patch`.

**apply** copies the template into a directory that does not exist or is empty, skipping `node_modules`, build
output, `.git` and credential files, then applies the patch (the one given with `--patch`, or a fresh plan).
Context lines must match exactly; there is no fuzz. If anything does not match, nothing is written.

**check** needs a patched copy with dependencies installed (`--install` runs `npm ci` first). It starts
`demo/run.mjs` on a free loopback port twice:

1. boot 1: data equals `demo/seed.json`, mailbox empty, POST a fictitious `@example.test` invite, find it in
   `GET /api/demo/mailbox` and in `.demo/mailbox/`;
2. boot 2: data equals the seed again and the mailbox is empty.

It reports blocked outgoing connections from `.demo/network.log` and labels known harmless ones.

## JSON

Every JSON document has `"schemaVersion": "1"` and `"tool": "clonetodemo"`. Errors look like:

```json
{ "schemaVersion": "1", "tool": "clonetodemo", "error": { "code": "DESTINATION_NOT_EMPTY", "message": "...", "hint": "..." } }
```

Fields are only added within schema 1; a removal or rename bumps `schemaVersion`.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | ok (`inspect`/`plan`: supported template) |
| 1 | `check` failed, or a patch did not apply (`PATCH_CONFLICT`) |
| 2 | usage error: unknown command or option, missing argument, destination not empty, copy not patched |
| 3 | template unsupported (a blocking item exists) |
| 4 | template supported with pending adaptations |
| 5 | file system error or internal error |

## Error codes

| Area | Codes |
| --- | --- |
| Arguments | `MISSING_ARGUMENT`, `MISSING_OPTION`, `UNEXPECTED_ARGUMENT`, `UNKNOWN_COMMAND`, `BAD_OPTION`, `BAD_ARGUMENTS` |
| Template | `TEMPLATE_NOT_FOUND`, `NO_PACKAGE_JSON`, `INVALID_PACKAGE_JSON`, `FILE_TOO_LARGE`, `TEMPLATE_UNSUPPORTED`, `TEMPLATE_CHANGED`, `REWRITE_FAILED` |
| Patch and copy | `INVALID_PATCH`, `PATCH_CONFLICT`, `DESTINATION_NOT_EMPTY`, `DESTINATION_OVERLAPS`, `WRITE_FAILED` |
| Check | `COPY_NOT_FOUND`, `NOT_A_PROJECT`, `NOT_PATCHED`, `NOT_INSTALLED`, `INSTALL_FAILED`, `DEMO_DID_NOT_START` |
| Other | `INTERNAL_ERROR` |
