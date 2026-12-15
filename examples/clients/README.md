# MCP client configurations

Each folder holds the file a client reads, in the place that client looks for it.
Replace `/absolute/path/to/clonetodemo/dist/mcp.js` with the real path after
`npm ci && npm run build` (or use `clonetodemo-mcp` from `npm install -g` once the package is published).

| Client | File | Copy it to |
| --- | --- | --- |
| Claude Code | [`claude-code/.mcp.json`](claude-code/.mcp.json) | project root |
| OpenAI Codex | [`codex/.codex/config.toml`](codex/.codex/config.toml) | project root (trusted project) or `~/.codex/config.toml` |
| Cursor | [`cursor/.cursor/mcp.json`](cursor/.cursor/mcp.json) | project root |
| Google Antigravity | [`antigravity/.agents/mcp_config.json`](antigravity/.agents/mcp_config.json) | project root |

The server exposes two read-only tools: `inspect_template` and `plan_demo`.

## Compatibility record

Only what was actually run is marked verified. The protocol test (`npm run test:mcp`)
uses the official MCP SDK client over stdio: it proves the protocol, not any editor.

| Client | Version | System | Tool detection | Tool call | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| MCP SDK client (protocol test) | @modelcontextprotocol/sdk 1.32.2 | Linux x86_64, Node 22.23.5 | 2 tools listed | `inspect_template` and `plan_demo` return results | verified (protocol only) | `npm run test:mcp`, [docs/evidence/mcp-protocol-test.txt](../../docs/evidence/mcp-protocol-test.txt) |
| Claude Code | 2.1.347 | Linux x86_64 | `.mcp.json` read, server listed, "Pending approval" | not run (approval and a model session were not done) | pending | [docs/evidence/claude-code-mcp-list.txt](../../docs/evidence/claude-code-mcp-list.txt) |
| OpenAI Codex | not installed | — | not run | not run | not verified | — |
| Cursor | not installed | — | not run | not run | not verified | — |
| Google Antigravity | not installed | — | not run | not run | not verified | — |

To verify a client, open a project that contains its file, ask the agent to call
`inspect_template` with the path of `examples/starter`, and record the client version,
system, whether the two tools were listed, the result and a screenshot or log in this table.
