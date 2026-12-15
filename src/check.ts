import { readdir, readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { CloneToDemoError, ExitCode } from './errors.js';
import { exists, isDirectory } from './fsutil.js';
import { freePort, runToCompletion, startProcess, stopProcess, waitForHttp, type RunningProcess } from './proc.js';
import { SCHEMA_VERSION, TOOL_NAME } from './version.js';

export interface CheckOptions {
  /** Run `npm ci` first. This is the only step that downloads anything. */
  install?: boolean;
  /** Path of the endpoint that sends an invitation. */
  invitePath?: string;
  /** JSON field that carries the invited email address. */
  inviteField?: string;
  /** Milliseconds to wait for each boot. */
  bootTimeoutMs?: number;
  /** Progress lines, written to stderr by the CLI. */
  log?: (line: string) => void;
}

export interface CheckStep {
  id: string;
  ok: boolean;
  detail: string;
}

export interface BlockedConnection {
  host: string;
  port: number | null;
  /** Known, harmless attempts are labelled so they do not look like app traffic. */
  note: string | null;
}

export interface BootReport {
  boot: number;
  port: number;
  readyMs: number;
  dataMatchesSeed: boolean | null;
  mailboxEmptyAtStart: boolean;
  invite: { to: string; status: number; messageId: string | null } | null;
  mailboxEntryViaHttp: boolean | null;
  mailboxEntryOnDisk: boolean | null;
  blockedConnections: BlockedConnection[];
}

export interface CheckReport {
  schemaVersion: string;
  tool: string;
  command: 'check';
  copy: string;
  ok: boolean;
  scripts: { demo: string; reset: string | null };
  install: { ran: boolean; ms: number | null; exitCode: number | null };
  boots: BootReport[];
  steps: CheckStep[];
}

const KNOWN_ATTEMPTS: Record<string, string> = {
  'registry.npmjs.org': 'next dev version check; blocked, the app does not need it',
  'telemetry.nextjs.org': 'Next.js telemetry; blocked',
};

interface MailboxMessage {
  id: string;
  to: string[];
}

async function findScripts(copy: string): Promise<{ demo: string; reset: string | null }> {
  const pkgPath = path.join(copy, 'package.json');
  if (!(await exists(pkgPath))) {
    throw new CloneToDemoError('NOT_A_PROJECT', `No package.json in ${copy}`, ExitCode.USAGE);
  }
  const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
  const entries = Object.entries(pkg.scripts ?? {});
  const demo = entries.find(([, value]) => value.trim() === 'node demo/run.mjs')?.[0];
  const reset = entries.find(([, value]) => value.trim() === 'node demo/run.mjs --reset-only')?.[0] ?? null;
  if (!demo || !(await exists(path.join(copy, 'demo', 'run.mjs')))) {
    throw new CloneToDemoError(
      'NOT_PATCHED',
      `${copy} has no CloneToDemo demo script`,
      ExitCode.USAGE,
      'Create a patched copy first: clonetodemo apply <template> --into <new-dir>',
    );
  }
  return { demo, reset };
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return undefined;
  }
}

async function readBlocked(copy: string): Promise<BlockedConnection[]> {
  let text = '';
  try {
    text = await readFile(path.join(copy, '.demo', 'network.log'), 'utf8');
  } catch {
    return [];
  }
  const seen = new Map<string, BlockedConnection>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as { host?: string; port?: number };
      const host = entry.host ?? 'unknown';
      const port = typeof entry.port === 'number' ? entry.port : null;
      seen.set(`${host}:${port}`, { host, port, note: KNOWN_ATTEMPTS[host] ?? null });
    } catch {
      // Ignore partial lines.
    }
  }
  return [...seen.values()];
}

async function mailboxFiles(copy: string): Promise<string[]> {
  try {
    return (await readdir(path.join(copy, '.demo', 'mailbox'))).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
}

async function getMailbox(base: string): Promise<MailboxMessage[]> {
  const response = await fetch(`${base}/api/demo/mailbox`, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`GET /api/demo/mailbox answered ${response.status}`);
  const body = (await response.json()) as { messages?: MailboxMessage[] };
  return body.messages ?? [];
}

async function boot(
  copy: string,
  number: number,
  sendInvite: boolean,
  options: Required<Pick<CheckOptions, 'invitePath' | 'inviteField' | 'bootTimeoutMs'>> & { log: (line: string) => void },
): Promise<BootReport> {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  options.log(`boot ${number}: starting the demo on ${base}`);
  const proc: RunningProcess = startProcess(process.execPath, [path.join('demo', 'run.mjs'), '--port', String(port)], { cwd: copy });
  try {
    let readyMs: number;
    try {
      readyMs = await waitForHttp(`${base}/api/demo/mailbox`, proc, options.bootTimeoutMs);
    } catch (error) {
      throw new CloneToDemoError(
        'DEMO_DID_NOT_START',
        `${(error as Error).message}. Last output:\n${proc.output().split('\n').slice(-15).join('\n')}`,
        ExitCode.CHECK_FAILED,
      );
    }
    const seed = await readJson(path.join(copy, 'demo', 'seed.json'));
    const data = await readJson(path.join(copy, '.demo', 'data.json'));
    const dataMatchesSeed = seed === undefined ? null : isDeepStrictEqual(seed, data);
    const before = await getMailbox(base);
    const report: BootReport = {
      boot: number,
      port,
      readyMs,
      dataMatchesSeed,
      mailboxEmptyAtStart: before.length === 0 && (await mailboxFiles(copy)).length === 0,
      invite: null,
      mailboxEntryViaHttp: null,
      mailboxEntryOnDisk: null,
      blockedConnections: [],
    };
    if (sendInvite) {
      const to = `check.${Date.now()}@example.test`;
      options.log(`boot ${number}: inviting ${to}`);
      const response = await fetch(`${base}${options.invitePath}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ [options.inviteField]: to }),
        signal: AbortSignal.timeout(120_000),
      });
      const body = (await response.json().catch(() => ({}))) as { messageId?: unknown };
      const messageId = typeof body.messageId === 'string' ? body.messageId : null;
      report.invite = { to, status: response.status, messageId };
      const after = await getMailbox(base);
      const match = after.find((message) => message.to.includes(to));
      report.mailboxEntryViaHttp = Boolean(match);
      report.mailboxEntryOnDisk = match ? (await mailboxFiles(copy)).includes(`${match.id}.json`) : false;
    }
    report.blockedConnections = await readBlocked(copy);
    return report;
  } finally {
    await stopProcess(proc);
    options.log(`boot ${number}: stopped`);
  }
}

/**
 * Checks a patched copy end to end: optional install, two boots of the demo,
 * a fictitious invitation that must land in the local mailbox, and a restart
 * that must bring back the seed data with an empty mailbox.
 */
export async function checkCopy(copyPath: string, options: CheckOptions = {}): Promise<CheckReport> {
  const copy = path.resolve(copyPath);
  if (!(await isDirectory(copy))) {
    throw new CloneToDemoError('COPY_NOT_FOUND', `Directory not found: ${copyPath}`, ExitCode.USAGE);
  }
  const log = options.log ?? (() => {});
  const scripts = await findScripts(copy);
  const settings = {
    invitePath: options.invitePath ?? '/api/invitations',
    inviteField: options.inviteField ?? 'email',
    bootTimeoutMs: options.bootTimeoutMs ?? 180_000,
    log,
  };

  const install: CheckReport['install'] = { ran: false, ms: null, exitCode: null };
  if (options.install) {
    log('install: npm ci (the only step that uses the network)');
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const result = await runToCompletion(npm, ['ci', '--no-audit', '--no-fund'], { cwd: copy });
    Object.assign(install, { ran: true, ms: result.ms, exitCode: result.code });
    if (result.code !== 0) {
      throw new CloneToDemoError('INSTALL_FAILED', `npm ci failed:\n${result.output.split('\n').slice(-15).join('\n')}`, ExitCode.CHECK_FAILED);
    }
  }
  if (!(await exists(path.join(copy, 'node_modules', 'next')))) {
    throw new CloneToDemoError('NOT_INSTALLED', `Dependencies are not installed in ${copyPath}`, ExitCode.USAGE, 'Run npm ci in the copy, or pass --install.');
  }

  const first = await boot(copy, 1, true, settings);
  const second = await boot(copy, 2, false, settings);

  const steps: CheckStep[] = [
    {
      id: 'boot1-seed',
      ok: first.dataMatchesSeed !== false,
      detail: first.dataMatchesSeed === null ? 'no demo/seed.json; this template keeps no data' : 'data equals demo/seed.json',
    },
    { id: 'boot1-empty-mailbox', ok: first.mailboxEmptyAtStart, detail: 'mailbox empty after start' },
    {
      id: 'invite-accepted',
      ok: first.invite !== null && first.invite.status >= 200 && first.invite.status < 300,
      detail: `POST ${settings.invitePath} answered ${first.invite?.status ?? 'nothing'}`,
    },
    { id: 'mailbox-http', ok: first.mailboxEntryViaHttp === true, detail: 'GET /api/demo/mailbox lists the invitation' },
    { id: 'mailbox-disk', ok: first.mailboxEntryOnDisk === true, detail: '.demo/mailbox holds the message file' },
    {
      id: 'restart-seed',
      ok: second.dataMatchesSeed !== false,
      detail: second.dataMatchesSeed === null ? 'no demo/seed.json' : 'after restart the data equals demo/seed.json again',
    },
    { id: 'restart-empty-mailbox', ok: second.mailboxEmptyAtStart, detail: 'after restart the earlier invitation is gone' },
  ];
  return {
    schemaVersion: SCHEMA_VERSION,
    tool: TOOL_NAME,
    command: 'check',
    copy,
    ok: steps.every((step) => step.ok),
    scripts,
    install,
    boots: [first, second],
    steps,
  };
}
