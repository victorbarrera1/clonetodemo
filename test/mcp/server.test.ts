import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mcpPath, nodemailerApp, repoRoot, starter } from '../helpers/paths.js';

// A real MCP client talks to dist/mcp.js over stdio. This proves the protocol,
// not compatibility with any particular editor or agent.
let client: Client;
let stderr = '';

beforeAll(async () => {
  const transport = new StdioClientTransport({ command: process.execPath, args: [mcpPath], cwd: repoRoot, stderr: 'pipe' });
  transport.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  client = new Client({ name: 'clonetodemo-test-client', version: '1.0.0' });
  await client.connect(transport);
});
afterAll(async () => client?.close());

function text(result: Awaited<ReturnType<Client['callTool']>>, index = 0): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content[index]?.text ?? '';
}

describe('MCP server over stdio', () => {
  it('initializes and reports its name', () => {
    expect(client.getServerVersion()).toMatchObject({ name: 'clonetodemo' });
  });

  it('lists inspect_template and plan_demo with input schemas', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(['inspect_template', 'plan_demo']);
    const plan = tools.find((tool) => tool.name === 'plan_demo');
    expect(plan?.inputSchema.required).toEqual(['template']);
    expect(plan?.annotations?.readOnlyHint).toBe(true);
  });

  it('inspect_template reports the demo template as supported', async () => {
    const result = await client.callTool({ name: 'inspect_template', arguments: { template: 'examples/starter' } });
    expect(result.isError).toBeFalsy();
    const report = JSON.parse(text(result));
    expect(report).toMatchObject({ schemaVersion: '1', command: 'inspect', status: 'supported', template: starter });
    expect(result.structuredContent).toMatchObject({ status: 'supported' });
  });

  it('plan_demo returns the patch without writing files', async () => {
    const result = await client.callTool({ name: 'plan_demo', arguments: { template: starter } });
    expect(result.isError).toBeFalsy();
    const summary = JSON.parse(text(result));
    expect(summary.files.map((file: { path: string }) => file.path)).toContain('lib/clonetodemo/mail-adapter.ts');
    expect(text(result, 1)).toContain('diff --git a/lib/email.ts b/lib/email.ts');
  });

  it('returns a tool error for an unsupported template', async () => {
    const result = await client.callTool({ name: 'plan_demo', arguments: { template: nodemailerApp, includePatch: false } });
    expect(result.isError).toBe(true);
    expect(JSON.parse(text(result)).error.code).toBe('TEMPLATE_UNSUPPORTED');
  });

  it('rejects invalid arguments', async () => {
    const result = await client.callTool({ name: 'inspect_template', arguments: { template: '' } }).catch((error: Error) => ({
      isError: true,
      content: [{ type: 'text', text: error.message }],
    }));
    expect(result.isError).toBe(true);
    expect(text(result as Awaited<ReturnType<Client['callTool']>>)).toMatch(/template must not be empty|Invalid/);
  });

  it('logs to stderr only', () => {
    expect(stderr).toContain('[clonetodemo-mcp] ready');
    expect(stderr).toContain('inspect_template examples/starter');
  });
});
