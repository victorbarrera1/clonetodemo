import { execFileSync } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { localMailboxSource, mailAdapterSource } from '../../src/templates.js';
import { OFFLINE_GUARD_SOURCE } from '../../src/guard.js';
import { tempDir } from '../helpers/paths.js';

// The generated adapter is compiled to CommonJS and exercised in child processes,
// so every case gets its own NODE_ENV and CLONETODEMO_DEMO values.
let dir = '';
let cleanup: () => Promise<void> = async () => {};

function compile(source: string): string {
  return ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
}

beforeAll(async () => {
  const t = await tempDir('clonetodemo-generated-');
  dir = t.dir;
  cleanup = t.cleanup;
  await writeFile(path.join(dir, 'package.json'), '{ "type": "commonjs" }\n');
  await writeFile(path.join(dir, 'mail-adapter.js'), compile(mailAdapterSource()));
  await writeFile(path.join(dir, 'local-mailbox.js'), compile(localMailboxSource()));
  await writeFile(path.join(dir, 'guard.cjs'), OFFLINE_GUARD_SOURCE);
  await writeFile(
    path.join(dir, 'probe.js'),
    `const { createDemoAwareClient } = require('./mail-adapter');
let realCreated = false;
const client = createDemoAwareClient(() => { realCreated = true; return { kind: 'real' }; });
(async () => {
  let sent = null;
  if (client.kind !== 'real') sent = await client.emails.send({ from: 'a@example.test', to: 'b@example.test', subject: 'Hi', text: 'Body' });
  const mailboxLoaded = Object.keys(require.cache).some((k) => k.endsWith('local-mailbox.js'));
  console.log(JSON.stringify({ realCreated, kind: client.kind ?? 'demo', sent, mailboxLoaded }));
})();
`,
  );
});
afterAll(async () => cleanup());

function probe(env: Record<string, string>): { realCreated: boolean; kind: string; sent: { data: { id: string } } | null; mailboxLoaded: boolean } {
  const out = execFileSync(process.execPath, ['probe.js'], { cwd: dir, env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

describe('production configuration', () => {
  it('uses the real client and never loads the mailbox when NODE_ENV=production, even with the demo flag', () => {
    const result = probe({ NODE_ENV: 'production', CLONETODEMO_DEMO: '1', CLONETODEMO_MAILBOX_DIR: path.join(dir, 'mb-prod') });
    expect(result).toEqual({ realCreated: true, kind: 'real', sent: null, mailboxLoaded: false });
  });

  it('uses the real client when the demo flag is absent', () => {
    const result = probe({ NODE_ENV: 'development' });
    expect(result).toMatchObject({ realCreated: true, kind: 'real', mailboxLoaded: false });
  });

  it('the mailbox module itself refuses to write in production', () => {
    const script = "require('./local-mailbox').deliverToLocalMailbox({ to: 'x@example.test' }).then(() => console.log('wrote'), (e) => console.log('refused:' + e.message));";
    const out = execFileSync(process.execPath, ['-e', script], { cwd: dir, env: { PATH: process.env.PATH ?? '', NODE_ENV: 'production', CLONETODEMO_DEMO: '1' }, encoding: 'utf8' });
    expect(out).toContain('refused:The CloneToDemo mailbox only runs in demo mode');
  });
});

describe('demo configuration', () => {
  it('stores the message in the local mailbox without creating the real client', async () => {
    const mailbox = path.join(dir, 'mb-demo');
    const result = probe({ NODE_ENV: 'development', CLONETODEMO_DEMO: '1', CLONETODEMO_MAILBOX_DIR: mailbox });
    expect(result.realCreated).toBe(false);
    expect(result.mailboxLoaded).toBe(true);
    expect(result.sent?.data.id).toMatch(/^demo_\d+_[0-9a-f]{8}$/);
    const files = await readdir(mailbox);
    expect(files).toEqual([`${result.sent?.data.id}.json`]);
    const message = JSON.parse(await readFile(path.join(mailbox, files[0] as string), 'utf8'));
    expect(message).toMatchObject({ to: ['b@example.test'], subject: 'Hi', text: 'Body' });
  });
});

describe('offline guard', () => {
  it('blocks a public host, lets loopback through and logs the attempt', async () => {
    const log = path.join(dir, 'net.log');
    const script = `
const http = require('node:http');
const net = require('node:net');
const server = http.createServer((q, r) => r.end('local-ok')).listen(0, '127.0.0.1', async () => {
  const port = server.address().port;
  const local = await fetch('http://127.0.0.1:' + port).then((r) => r.text(), (e) => 'ERR ' + e.message);
  const remote = await new Promise((resolve) => {
    const s = net.connect({ host: 'example.com', port: 443 });
    s.on('connect', () => resolve('connected'));
    s.on('error', (e) => resolve('blocked ' + e.code));
  });
  console.log(JSON.stringify({ local, remote }));
  server.close();
});`;
    const out = execFileSync(process.execPath, ['--require', path.join(dir, 'guard.cjs'), '-e', script], {
      cwd: dir,
      env: { PATH: process.env.PATH ?? '', CLONETODEMO_NET_LOG: log },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(JSON.parse(out.trim())).toEqual({ local: 'local-ok', remote: 'blocked ECONNREFUSED' });
    const entries = (await readFile(log, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(entries).toEqual([expect.objectContaining({ host: 'example.com', port: 443 })]);
  });
});
