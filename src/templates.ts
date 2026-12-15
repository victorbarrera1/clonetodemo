import path from 'node:path';
import { DEMO_SENDER } from './inspect.js';

/** Everything the generated files need to know about the template. */
export interface GenerationContext {
  routerDir: string;
  adapterDir: string;
  dataEnvVar: string | null;
  providerSecretVars: string[];
  senderVars: string[];
  appUrlVars: string[];
  localSecretVars: string[];
  scriptName: string;
  resetScriptName: string;
}

/** Relative module specifier from one file to another (POSIX, no extension). */
export function moduleSpecifier(fromFile: string, toFileNoExt: string): string {
  let rel = path.posix.relative(path.posix.dirname(fromFile), toFileNoExt);
  if (!rel.startsWith('.')) rel = `./${rel}`;
  return rel;
}

export function mailAdapterSource(): string {
  return `/**
 * Added by CloneToDemo for the local demo mode. Safe to delete together with ./local-mailbox.ts.
 *
 * Demo mode is on only when CLONETODEMO_DEMO=1 and NODE_ENV is not "production" (npm run demo sets both).
 * Then the email client is replaced by one that stores every message in a local mailbox folder.
 * In every other case the real client is created exactly as before, so production does not change.
 */
export interface DemoSendResult {
  data: { id: string } | null;
  error: { name: string; message: string } | null;
}

export function isDemoMailEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.CLONETODEMO_DEMO === '1' && env.NODE_ENV !== 'production';
}

export function createDemoAwareClient<T>(createRealClient: () => T): T {
  if (!isDemoMailEnabled()) {
    if (process.env.CLONETODEMO_DEMO === '1') {
      console.warn('[clonetodemo] CLONETODEMO_DEMO is ignored because NODE_ENV=production');
    }
    return createRealClient();
  }
  const demoClient = {
    emails: {
      async send(payload: Record<string, unknown>): Promise<DemoSendResult> {
        // Loaded on demand so production never imports the mailbox module.
        const { deliverToLocalMailbox } = await import('./local-mailbox');
        const id = await deliverToLocalMailbox(payload);
        return { data: { id }, error: null };
      },
    },
  };
  return demoClient as unknown as T;
}
`;
}

export function localMailboxSource(): string {
  return `/**
 * Added by CloneToDemo. A file-based mailbox for demo mode: one JSON file per message.
 * Nothing here talks to the network. It refuses to run outside demo mode.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export interface MailboxMessage {
  id: string;
  receivedAt: string;
  from: string;
  to: string[];
  subject: string;
  text: string | null;
  html: string | null;
  note: string | null;
}

function assertDemoMode(): void {
  if (process.env.NODE_ENV === 'production' || process.env.CLONETODEMO_DEMO !== '1') {
    throw new Error('The CloneToDemo mailbox only runs in demo mode (npm run demo).');
  }
}

function mailboxDir(): string {
  return path.resolve(process.env.CLONETODEMO_MAILBOX_DIR ?? '.demo/mailbox');
}

function asList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') return [value];
  return [];
}

export async function deliverToLocalMailbox(payload: Record<string, unknown>): Promise<string> {
  assertDemoMode();
  const id = \`demo_\${Date.now()}_\${randomUUID().slice(0, 8)}\`;
  const message: MailboxMessage = {
    id,
    receivedAt: new Date().toISOString(),
    from: typeof payload.from === 'string' ? payload.from : '',
    to: asList(payload.to),
    subject: typeof payload.subject === 'string' ? payload.subject : '',
    text: typeof payload.text === 'string' ? payload.text : null,
    html: typeof payload.html === 'string' ? payload.html : null,
    note: payload.react ? 'React email body is not rendered by the demo mailbox' : null,
  };
  await mkdir(mailboxDir(), { recursive: true });
  await writeFile(path.join(mailboxDir(), \`\${id}.json\`), JSON.stringify(message, null, 2) + '\\n', 'utf8');
  console.error(\`[clonetodemo] email to \${message.to.join(', ')} stored in the local mailbox (\${id})\`);
  return id;
}

export async function listLocalMailbox(): Promise<MailboxMessage[]> {
  assertDemoMode();
  let names: string[];
  try {
    names = await readdir(mailboxDir());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const messages = await Promise.all(
    names
      .filter((name) => name.endsWith('.json'))
      .map(async (name) => JSON.parse(await readFile(path.join(mailboxDir(), name), 'utf8')) as MailboxMessage),
  );
  return messages.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
}
`;
}

export function mailboxPageSource(ctx: GenerationContext): string {
  const pageFile = `${ctx.routerDir}/demo/mailbox/page.tsx`;
  const adapter = moduleSpecifier(pageFile, `${ctx.adapterDir}/mail-adapter`);
  const mailbox = moduleSpecifier(pageFile, `${ctx.adapterDir}/local-mailbox`);
  return `// Added by CloneToDemo. Shows the local demo mailbox. Returns 404 outside demo mode.
import { notFound } from 'next/navigation';
import { isDemoMailEnabled } from '${adapter}';

export const dynamic = 'force-dynamic';

export default async function DemoMailboxPage() {
  if (!isDemoMailEnabled()) notFound();
  const { listLocalMailbox } = await import('${mailbox}');
  const messages = await listLocalMailbox();
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 760, margin: '2rem auto', padding: '0 1rem' }}>
      <h1>Demo mailbox</h1>
      <p>
        Emails sent while <code>npm run demo</code> runs land here instead of a real provider. Restarting the demo empties
        this mailbox.
      </p>
      {messages.length === 0 ? <p>No messages yet.</p> : null}
      {messages.map((message) => (
        <article key={message.id} data-testid="demo-message" style={{ border: '1px solid #ccc', borderRadius: 8, padding: 12, marginBottom: 12 }}>
          <h2 style={{ fontSize: 18, margin: 0 }}>{message.subject}</h2>
          <p style={{ margin: '4px 0' }}>
            To <strong>{message.to.join(', ')}</strong> from {message.from} · {message.receivedAt}
          </p>
          {message.text ? <pre style={{ whiteSpace: 'pre-wrap' }}>{message.text}</pre> : null}
          {message.html ? <iframe title={message.subject} sandbox="" srcDoc={message.html} style={{ width: '100%', border: '1px solid #eee' }} /> : null}
          {message.note ? <p><em>{message.note}</em></p> : null}
        </article>
      ))}
    </main>
  );
}
`;
}

export function mailboxRouteSource(ctx: GenerationContext): string {
  const routeFile = `${ctx.routerDir}/api/demo/mailbox/route.ts`;
  const adapter = moduleSpecifier(routeFile, `${ctx.adapterDir}/mail-adapter`);
  const mailbox = moduleSpecifier(routeFile, `${ctx.adapterDir}/local-mailbox`);
  return `// Added by CloneToDemo. JSON view of the local demo mailbox. Returns 404 outside demo mode.
import { isDemoMailEnabled } from '${adapter}';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  if (!isDemoMailEnabled()) return Response.json({ error: 'Not found' }, { status: 404 });
  const { listLocalMailbox } = await import('${mailbox}');
  return Response.json({ schemaVersion: '1', messages: await listLocalMailbox() });
}
`;
}

/** Fictitious data. Every address uses the reserved .test domain (RFC 2606), so nothing can be delivered. */
export function seedSource(): string {
  const seed = {
    team: { name: 'Demo Team' },
    users: [
      { id: 'user_demo_owner', name: 'Ada Demo', email: 'ada@example.test', role: 'owner' },
      { id: 'user_demo_member_1', name: 'Grace Demo', email: 'grace@example.test', role: 'member' },
      { id: 'user_demo_member_2', name: 'Alan Demo', email: 'alan@example.test', role: 'member' },
    ],
    invitations: [],
  };
  return JSON.stringify(seed, null, 2) + '\n';
}

export function runScriptSource(ctx: GenerationContext): string {
  const fixed: Record<string, string> = {
    CLONETODEMO_DEMO: '1',
    NEXT_TELEMETRY_DISABLED: '1',
  };
  for (const name of ctx.senderVars) fixed[name] = DEMO_SENDER;
  const lines = [
    `#!/usr/bin/env node`,
    `// Added by CloneToDemo. Starts this project in demo mode with fictitious data and a local mailbox.`,
    `// It needs no provider credentials and blocks outgoing network connections (see demo/README.md).`,
    `//   npm run ${ctx.scriptName}                  start on port 3000 (or $PORT)`,
    `//   npm run ${ctx.scriptName} -- --port 4000   choose a port`,
    `//   npm run ${ctx.resetScriptName}            only restore the demo data and empty the mailbox`,
    `// Stop with Ctrl+C. Every start restores the data from demo/seed.json and empties the mailbox.`,
    `import { spawn } from 'node:child_process';`,
    `import { cpSync, mkdirSync, rmSync } from 'node:fs';`,
    `import { randomBytes } from 'node:crypto';`,
    `import { createRequire } from 'node:module';`,
    `import path from 'node:path';`,
    `import { fileURLToPath } from 'node:url';`,
    ``,
    `const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');`,
    `const stateDir = path.join(projectRoot, '.demo');`,
    `const args = process.argv.slice(2);`,
    `const resetOnly = args.includes('--reset-only');`,
    `const portFlag = args.indexOf('--port');`,
    `const port = Number(portFlag >= 0 ? args[portFlag + 1] : process.env.PORT ?? 3000);`,
    `if (!Number.isInteger(port) || port < 1 || port > 65535) {`,
    `  console.error('[demo] --port must be a number between 1 and 65535');`,
    `  process.exit(2);`,
    `}`,
    ``,
    `function resetDemoState() {`,
    `  rmSync(stateDir, { recursive: true, force: true });`,
    `  mkdirSync(path.join(stateDir, 'mailbox'), { recursive: true });`,
    ...(ctx.dataEnvVar ? [`  cpSync(path.join(projectRoot, 'demo', 'seed.json'), path.join(stateDir, 'data.json'));`] : []),
    `}`,
    ``,
    `resetDemoState();`,
    `console.log('[demo] demo data restored${ctx.dataEnvVar ? ' from demo/seed.json' : ''} and mailbox emptied (.demo/)');`,
    `if (resetOnly) process.exit(0);`,
    ``,
    `const env = { ...process.env };`,
    `// Provider credentials are blanked so the real email client can never be used by the demo.`,
    `for (const name of ${JSON.stringify(ctx.providerSecretVars)}) env[name] = '';`,
    `Object.assign(env, ${JSON.stringify(fixed, null, 2)}, {`,
    `  NODE_ENV: 'development',`,
    `  CLONETODEMO_MAILBOX_DIR: path.join(stateDir, 'mailbox'),`,
    `  CLONETODEMO_NET_LOG: path.join(stateDir, 'network.log'),`,
    ...(ctx.dataEnvVar ? [`  ${ctx.dataEnvVar}: path.join(stateDir, 'data.json'),`] : []),
    `});`,
    ...ctx.appUrlVars.map((name) => `env.${name} = \`http://127.0.0.1:\${port}\`;`),
    ...ctx.localSecretVars.map((name) => `env.${name} = randomBytes(32).toString('hex');`),
    `const guard = path.join(projectRoot, 'demo', 'offline-guard.cjs');`,
    `env.NODE_OPTIONS = [env.NODE_OPTIONS, \`--require \${JSON.stringify(guard)}\`].filter(Boolean).join(' ');`,
    ``,
    `const nextBin = createRequire(path.join(projectRoot, 'package.json')).resolve('next/dist/bin/next');`,
    `const child = spawn(process.execPath, [nextBin, 'dev', '--hostname', '127.0.0.1', '--port', String(port)], {`,
    `  cwd: projectRoot,`,
    `  env,`,
    `  stdio: 'inherit',`,
    `});`,
    `console.log(\`[demo] app:     http://127.0.0.1:\${port}\`);`,
    `console.log(\`[demo] mailbox: http://127.0.0.1:\${port}/demo/mailbox\`);`,
    `console.log('[demo] stop with Ctrl+C');`,
    ``,
    `for (const signal of ['SIGINT', 'SIGTERM']) {`,
    `  process.on(signal, () => child.kill(signal));`,
    `}`,
    `child.on('exit', (code, signal) => {`,
    `  console.log('[demo] stopped');`,
    `  process.exit(code ?? (signal ? 0 : 1));`,
    `});`,
    ``,
  ];
  return lines.join('\n');
}

export function demoReadmeSource(ctx: GenerationContext): string {
  return `# Demo mode (added by CloneToDemo)

This folder lets you run the project locally without provider credentials.

| Command | What it does |
|---|---|
| \`npm run ${ctx.scriptName}\` | Restores the demo data, empties the mailbox and starts \`next dev\` on 127.0.0.1:3000 |
| \`npm run ${ctx.scriptName} -- --port 4000\` | Same, on another port |
| \`npm run ${ctx.resetScriptName}\` | Only restores the demo data and empties the mailbox |
| Ctrl+C | Stops the demo server and its child processes |

While the demo runs:

- Emails are stored as JSON files in \`.demo/mailbox/\` and listed at \`/demo/mailbox\` (JSON at \`/api/demo/mailbox\`).
- ${ctx.dataEnvVar ? `\`${ctx.dataEnvVar}\` points to \`.demo/data.json\`, a copy of \`demo/seed.json\` with fictitious users.` : 'No data store was detected, so no demo data is seeded.'}
- \`${ctx.providerSecretVars.join('`, `') || 'provider keys'}\` ${ctx.providerSecretVars.length === 1 ? 'is' : 'are'} blanked, so the real email provider is never called.
- \`demo/offline-guard.cjs\` blocks outgoing connections to anything but this machine and logs attempts to \`.demo/network.log\`.

Every start resets \`.demo/\`, so the data is always the same and earlier invitations disappear.
To reset by hand, stop the demo and delete \`.demo/\`.

Production is unchanged: \`next build\` and \`next start\` never enable the mailbox, because demo mode requires
\`CLONETODEMO_DEMO=1\` and a \`NODE_ENV\` other than \`production\`.

To remove the demo mode, reverse the patch: \`git apply -R demo.patch\`.
`;
}
