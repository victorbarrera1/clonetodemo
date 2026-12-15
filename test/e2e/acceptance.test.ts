import { createServer, type Server } from 'node:http';
import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyToCopy } from '../../src/apply.js';
import { checkCopy, type CheckReport } from '../../src/check.js';
import { OFFLINE_GUARD_SOURCE } from '../../src/guard.js';
import { freePort, runToCompletion, startProcess, stopProcess, waitForHttp } from '../../src/proc.js';
import { starter, tempDir } from '../helpers/paths.js';

// Acceptance tests from the spec. They install real dependencies with npm ci
// (network) and then run the demo offline. Run with: npm run test:e2e
let work = '';
let cleanup: () => Promise<void> = async () => {};
const reports: CheckReport[] = [];

beforeAll(async () => {
  const t = await tempDir('clonetodemo-e2e-');
  work = t.dir;
  cleanup = t.cleanup;
});
afterAll(async () => cleanup());

describe('two clean patched copies', () => {
  for (const name of ['copy-1', 'copy-2']) {
    it(`${name}: installs, receives a fictitious invite in the local mailbox and resets on restart`, async () => {
      const copy = path.join(work, name);
      await applyToCopy(starter, copy);
      const report = await checkCopy(copy, { install: true });
      reports.push(report);
      expect(report.install).toMatchObject({ ran: true, exitCode: 0 });
      expect(report.steps.filter((step) => !step.ok)).toEqual([]);
      const [first, second] = report.boots;
      expect(first?.invite?.to).toMatch(/@example\.test$/);
      expect(first?.mailboxEntryViaHttp).toBe(true);
      expect(second?.dataMatchesSeed).toBe(true);
      expect(second?.mailboxEmptyAtStart).toBe(true);
      // Only the known Next.js version check may try to leave, and it is blocked.
      const hosts = report.boots.flatMap((boot) => boot.blockedConnections.map((item) => item.host));
      expect(hosts.filter((host) => host !== 'registry.npmjs.org')).toEqual([]);
    });
  }
});

describe('production configuration', () => {
  let fakeResend: Server;
  const requests: Array<{ url: string; body: string }> = [];
  let resendPort = 0;

  beforeAll(async () => {
    resendPort = await freePort();
    fakeResend = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
      request.on('end', () => {
        requests.push({ url: request.url ?? '', body });
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ id: 'fake-resend-1' }));
      });
    });
    await new Promise<void>((resolve) => fakeResend.listen(resendPort, '127.0.0.1', resolve));
  });
  afterAll(() => new Promise<void>((resolve) => fakeResend.close(() => resolve())));

  it('next build + next start ignore CLONETODEMO_DEMO and never load the fake mailbox', async () => {
    const copy = path.join(work, 'copy-1');
    const guard = path.join(work, 'guard.cjs');
    await writeFile(guard, OFFLINE_GUARD_SOURCE);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'production',
      NEXT_TELEMETRY_DISABLED: '1',
      // Someone forgot the demo flag in a production environment.
      CLONETODEMO_DEMO: '1',
      CLONETODEMO_MAILBOX_DIR: path.join(work, 'prod-mailbox'),
      // A test key and a local stand-in for the Resend API: nothing real is sent.
      RESEND_API_KEY: 're_test_not_a_real_key',
      RESEND_BASE_URL: `http://127.0.0.1:${resendPort}`,
      EMAIL_FROM: 'Prod Test <prod@example.test>',
      DATA_FILE: path.join(work, 'prod-data.json'),
      NODE_OPTIONS: `--require ${JSON.stringify(guard)}`,
      CLONETODEMO_NET_LOG: path.join(work, 'prod-network.log'),
    };
    const nextBin = path.join(copy, 'node_modules', 'next', 'dist', 'bin', 'next');
    const build = await runToCompletion(process.execPath, [nextBin, 'build'], { cwd: copy, env });
    expect(build.code, build.output).toBe(0);

    const port = await freePort();
    const server = startProcess(process.execPath, [nextBin, 'start', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: copy, env });
    try {
      const base = `http://127.0.0.1:${port}`;
      await waitForHttp(`${base}/`, server, 120_000);
      expect((await fetch(`${base}/demo/mailbox`)).status).toBe(404);
      expect((await fetch(`${base}/api/demo/mailbox`)).status).toBe(404);
      const invite = await fetch(`${base}/api/invitations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'prod.check@example.test' }),
      });
      const body = (await invite.json()) as { messageId?: string };
      expect(invite.status).toBe(200);
      // The id comes from the Resend client, not from the local mailbox (demo_...).
      expect(body.messageId).toBe('fake-resend-1');
      expect(requests).toHaveLength(1);
      expect(requests[0]?.url).toBe('/emails');
      expect(JSON.parse(requests[0]?.body ?? '{}')).toMatchObject({ to: 'prod.check@example.test' });
      await expect(readdir(path.join(work, 'prod-mailbox'))).rejects.toMatchObject({ code: 'ENOENT' });
      expect(server.output()).toContain('CLONETODEMO_DEMO is ignored because NODE_ENV=production');
    } finally {
      await stopProcess(server);
    }
  });
});
