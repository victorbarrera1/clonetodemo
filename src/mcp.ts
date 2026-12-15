#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import path from 'node:path';
import { z } from 'zod';
import { CloneToDemoError } from './errors.js';
import { inspectTemplate } from './inspect.js';
import { planDemo } from './plan.js';
import { TOOL_NAME, TOOL_VERSION } from './version.js';

// stdout carries the MCP protocol only. Every log line goes to stderr.
function log(message: string): void {
  process.stderr.write(`[${TOOL_NAME}-mcp] ${message}\n`);
}

const templateArg = z
  .string()
  .min(1, 'template must not be empty')
  .max(4096)
  .refine((value) => !value.includes('\0'), 'template must not contain NUL bytes')
  .describe('Path to the template directory, absolute or relative to the server working directory');

function resolveTemplate(template: string): string {
  return path.resolve(process.cwd(), template);
}

function failure(error: unknown) {
  const known = error instanceof CloneToDemoError;
  const payload = {
    error: {
      code: known ? error.code : 'INTERNAL_ERROR',
      message: (error as Error).message,
      ...(known && error.hint ? { hint: error.hint } : {}),
    },
  };
  return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] };
}

export function createServer(): McpServer {
  const server = new McpServer({ name: TOOL_NAME, version: TOOL_VERSION });

  server.registerTool(
    'inspect_template',
    {
      title: 'Inspect a Next.js template',
      description:
        'Reads package.json, .env.example and the email client setup of a Next.js template and reports whether CloneToDemo can turn it into a local demo (supported, partial or unsupported) and which adaptations are pending. Credential files such as .env.local are never opened. Read-only.',
      inputSchema: { template: templateArg },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ template }) => {
      log(`inspect_template ${template}`);
      try {
        const report = await inspectTemplate(resolveTemplate(template));
        return { content: [{ type: 'text', text: JSON.stringify(report, null, 2) }], structuredContent: { ...report } };
      } catch (error) {
        log(`inspect_template failed: ${(error as Error).message}`);
        return failure(error);
      }
    },
  );

  server.registerTool(
    'plan_demo',
    {
      title: 'Plan the demo patch',
      description:
        'Builds a reviewable unified diff (git apply compatible) that adds "npm run demo", resettable fictitious data, a mail adapter and a local mailbox to a supported template. Writes no files: the patch is returned for review. Apply it with the CLI (clonetodemo apply) in a disposable copy.',
      inputSchema: {
        template: templateArg,
        includePatch: z.boolean().default(true).describe('Return the full patch text (default true)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ template, includePatch }) => {
      log(`plan_demo ${template}`);
      try {
        const result = await planDemo(resolveTemplate(template));
        const summary = { ...result, patch: includePatch ? result.patch : undefined, patchBytes: Buffer.byteLength(result.patch) };
        const content: Array<{ type: 'text'; text: string }> = [
          { type: 'text', text: JSON.stringify({ ...summary, patch: undefined }, null, 2) },
        ];
        if (includePatch) content.push({ type: 'text', text: result.patch });
        return { content, structuredContent: { ...summary } };
      } catch (error) {
        log(`plan_demo failed: ${(error as Error).message}`);
        return failure(error);
      }
    },
  );

  return server;
}

async function main(): Promise<void> {
  const server = createServer();
  await server.connect(new StdioServerTransport());
  log(`ready (version ${TOOL_VERSION}, stdio)`);
}

main().catch((error: unknown) => {
  log(`fatal: ${(error as Error).stack ?? String(error)}`);
  process.exit(1);
});
