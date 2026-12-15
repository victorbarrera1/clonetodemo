#!/usr/bin/env node
/**
 * `npm run demo`: shows the problem and the fix on the bundled template.
 *
 *  1. Install the template dependencies once (the only step that downloads).
 *  2. Copy A, unpatched, offline, no API key: sending an invitation fails.
 *  3. Copy B, patched by CloneToDemo: the invitation lands in the local mailbox,
 *     and a restart brings back the seed data with an empty mailbox.
 *
 * Exits 0 only when both outcomes are detected.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyToCopy } from './apply.js';
import { checkCopy } from './check.js';
import { SKIPPED_DIRS, exists, isCredentialFile } from './fsutil.js';
import { OFFLINE_GUARD_SOURCE } from './guard.js';
import { freePort, runToCompletion, startProcess, stopProcess, waitForHttp } from './proc.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const template = path.join(repoRoot, 'examples', 'starter');
const keep = process.argv.includes('--keep');

function say(line = ''): void {
  process.stdout.write(`${line}\n`);
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Installs the template's locked dependencies once into a cache keyed by the lockfile. */
async function installedModules(): Promise<{ dir: string; ms: number | null }> {
  const lock = await readFile(path.join(template, 'package-lock.json'));
  const key = createHash('sha256').update(lock).digest('hex').slice(0, 16);
  const cacheDir = path.join(repoRoot, 'node_modules', '.cache', 'clonetodemo', `starter-${key}`);
  if (await exists(path.join(cacheDir, '.installed'))) return { dir: path.join(cacheDir, 'node_modules'), ms: null };
  await rm(cacheDir, { recursive: true, force: true });
  await mkdir(cacheDir, { recursive: true });
  await cp(path.join(template, 'package.json'), path.join(cacheDir, 'package.json'));
  await cp(path.join(template, 'package-lock.json'), path.join(cacheDir, 'package-lock.json'));
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = await runToCompletion(npm, ['ci', '--no-audit', '--no-fund'], { cwd: cacheDir });
  if (result.code !== 0) throw new Error(`npm ci for the example template failed:\n${result.output.slice(-2000)}`);
  await writeFile(path.join(cacheDir, '.installed'), new Date().toISOString());
  return { dir: path.join(cacheDir, 'node_modules'), ms: result.ms };
}

/** Gives a copy its own node_modules: hard links where possible, a plain copy otherwise. */
async function linkModules(modules: string, copy: string): Promise<void> {
  const target = path.join(copy, 'node_modules');
  if (process.platform === 'linux') {
    const result = spawnSync('cp', ['-al', modules, target]);
    if (result.status === 0) return;
  }
  await cp(modules, target, { recursive: true, verbatimSymlinks: true });
}

/** Copy A: the template as it is, started offline without an API key. */
async function runUnpatched(work: string, modules: string): Promise<{ ok: boolean; detail: string }> {
  const copy = path.join(work, 'a-unpatched');
  await cp(template, copy, {
    recursive: true,
    filter: (source) => !SKIPPED_DIRS.has(path.basename(source)) && !isCredentialFile(path.basename(source)),
  });
  await linkModules(modules, copy);
  const guard = path.join(work, 'offline-guard.cjs');
  await writeFile(guard, OFFLINE_GUARD_SOURCE);
  const port = await freePort();
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1', DATA_FILE: path.join(copy, 'data', 'app.json') };
  delete env.RESEND_API_KEY;
  env.NODE_OPTIONS = [env.NODE_OPTIONS, `--require ${JSON.stringify(guard)}`].filter(Boolean).join(' ');
  env.CLONETODEMO_NET_LOG = path.join(work, 'a-network.log');
  const nextBin = path.join(copy, 'node_modules', 'next', 'dist', 'bin', 'next');
  const proc = startProcess(process.execPath, [nextBin, 'dev', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: copy, env });
  try {
    // The home page does not import the email module, so it answers even without a key.
    await waitForHttp(`http://127.0.0.1:${port}/`, proc, 180_000);
    const response = await fetch(`http://127.0.0.1:${port}/api/invitations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'new.hire@example.test' }),
      signal: AbortSignal.timeout(120_000),
    });
    await response.arrayBuffer();
    // `new Resend(undefined)` throws when lib/email.ts loads, so the route fails before any request is sent.
    const reason = /Missing API key[^\n]*/.exec(proc.output())?.[0] ?? '';
    const expected = response.status >= 500 && reason !== '';
    return { ok: expected, detail: `POST /api/invitations → ${response.status}; server log: ${reason || '(no API key error found)'}` };
  } finally {
    await stopProcess(proc);
  }
}

async function main(): Promise<number> {
  say('CloneToDemo demo: a Next.js invite app without email credentials, before and after the patch');
  say('');
  const install = await installedModules();
  say(install.ms === null ? '0. Dependencies: already installed (cached)' : `0. Dependencies: npm ci in ${seconds(install.ms)} (the only network step)`);

  const work = await mkdtemp(path.join(os.tmpdir(), 'clonetodemo-demo-'));
  let unpatched = { ok: false, detail: '' };
  let patchedOk = false;
  try {
    say('1. Copy A, unpatched, offline, no RESEND_API_KEY: invite new.hire@example.test');
    unpatched = await runUnpatched(work, install.dir);
    say(`   ${unpatched.ok ? '✓ expected failure' : '✗ unexpected result'}: ${unpatched.detail}`);

    say('2. Copy B, patched by CloneToDemo: clonetodemo apply examples/starter --into <copy>');
    const copy = path.join(work, 'b-patched');
    const applied = await applyToCopy(template, copy);
    say(`   ${applied.files.length} files changed or added; credential files not copied: ${applied.notCopied.length}`);
    await linkModules(install.dir, copy);
    const started = Date.now();
    const report = await checkCopy(copy);
    const first = report.boots[0];
    for (const step of report.steps) say(`   ${step.ok ? '✓' : '✗'} ${step.detail}`);
    if (first?.invite) say(`   invitation for ${first.invite.to} stored as ${first.invite.messageId ?? '?'}`);
    const blocked = [...new Set(report.boots.flatMap((boot) => boot.blockedConnections.map((item) => `${item.host}:${item.port ?? ''}`)))];
    say(`   blocked outgoing connections: ${blocked.length ? blocked.join(', ') : 'none'} (no real email can leave)`);
    if (first) say(`   first boot ready in ${seconds(first.readyMs)}; whole check in ${seconds(Date.now() - started)}`);
    patchedOk = report.ok;
  } finally {
    if (keep) say(`Copies kept in ${work}`);
    else await rm(work, { recursive: true, force: true });
  }

  say('');
  const ok = unpatched.ok && patchedOk;
  say(ok ? 'Result: the failure without credentials and the working local demo were both detected.' : 'Result: the demo did not behave as expected.');
  return ok ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`demo failed: ${(error as Error).message}\n`);
    process.exitCode = 1;
  },
);
