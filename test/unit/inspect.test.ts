import { cp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectTemplate } from '../../src/inspect.js';
import { CloneToDemoError } from '../../src/errors.js';
import { nodemailerApp, partialSaas, srcLayout, starter, tempDir } from '../helpers/paths.js';

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => cleanup?.());

describe('inspectTemplate on the reference starter', () => {
  it('finds every supported pattern and nothing pending', async () => {
    const report = await inspectTemplate(starter);
    expect(report.status).toBe('supported');
    expect(report.pending).toEqual([]);
    expect(report.framework).toEqual({ name: 'next', version: '16.5.1' });
    expect(report.router).toEqual({ kind: 'app', dir: 'app' });
    expect(report.emailProvider).toEqual({ package: 'resend', version: '6.45.0', supported: true });
    expect(report.emailClients).toEqual([
      expect.objectContaining({ file: 'lib/email.ts', line: 3, identifier: 'resend', argsSource: 'process.env.RESEND_API_KEY' }),
    ]);
    expect(report.emailUsages).toEqual([expect.objectContaining({ method: 'emails.send', supported: true })]);
    expect(report.dataStore).toEqual({ kind: 'json-file', envVar: 'DATA_FILE' });
    const byName = Object.fromEntries(report.envExample.variables.map((v) => [v.name, v.classification]));
    expect(byName).toEqual({ RESEND_API_KEY: 'mail-provider-secret', EMAIL_FROM: 'mail-sender', APP_URL: 'app-url', DATA_FILE: 'data-file' });
    expect(report.schemaVersion).toBe('1');
  });

  it('never opens .env.local and does not leak its content', async () => {
    const tmp = await tempDir();
    cleanup = tmp.cleanup;
    const copy = path.join(tmp.dir, 'starter');
    await cp(starter, copy, { recursive: true });
    await writeFile(path.join(copy, '.env.local'), 'RESEND_API_KEY=re_live_CANARY_123\n');
    const report = await inspectTemplate(copy);
    expect(report.credentialFilesSkipped).toEqual(['.env.local']);
    expect(JSON.stringify(report)).not.toContain('CANARY');
  });
});

describe('inspectTemplate on other cases', () => {
  it('accepts a new case that follows the documented schema (src/ layout, alias, other names)', async () => {
    const report = await inspectTemplate(srcLayout);
    expect(report.status).toBe('supported');
    expect(report.router).toEqual({ kind: 'app', dir: 'src/app' });
    expect(report.envExample.file).toBe('.env.sample');
    expect(report.emailClients[0]).toMatchObject({ file: 'src/server/mailer.ts', identifier: 'mailer', className: 'ResendClient' });
    expect(report.emailUsages[0]).toMatchObject({ file: 'src/server/invite.ts', method: 'emails.send', supported: true });
    const mailerKey = report.envExample.variables.find((v) => v.name === 'MAILER_KEY');
    expect(mailerKey?.classification).toBe('mail-provider-secret');
    expect(report.dataStore?.envVar).toBe('TEAM_DB_FILE');
  });

  it('marks unknown integrations as pending adaptations without blocking the mail demo', async () => {
    const report = await inspectTemplate(partialSaas);
    expect(report.status).toBe('partial');
    const ids = report.pending.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining(['integration.stripe', 'integration.postgres', 'env.DATABASE_URL', 'env.STRIPE_SECRET_KEY', 'data.none', 'scripts.demo.exists']));
    expect(ids.some((id) => id.startsWith('email.method.batch.send'))).toBe(true);
    expect(report.pending.every((p) => !p.blocking)).toBe(true);
    expect(report.scripts).toEqual({ demoName: 'demo:local', conflict: true });
    const authSecret = report.envExample.variables.find((v) => v.name === 'AUTH_SECRET');
    expect(authSecret?.classification).toBe('local-secret');
  });

  it('reports a provider without adapter as unsupported', async () => {
    const report = await inspectTemplate(nodemailerApp);
    expect(report.status).toBe('unsupported');
    expect(report.pending.find((p) => p.id === 'email.unsupported-only')?.blocking).toBe(true);
  });

  it('rejects a missing directory with a usage error', async () => {
    await expect(inspectTemplate('/definitely/not/here')).rejects.toMatchObject({ code: 'TEMPLATE_NOT_FOUND', exitCode: 2 });
  });

  it('rejects a directory without package.json as unsupported', async () => {
    const tmp = await tempDir();
    cleanup = tmp.cleanup;
    const error = await inspectTemplate(tmp.dir).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CloneToDemoError);
    expect(error).toMatchObject({ code: 'NO_PACKAGE_JSON', exitCode: 3 });
  });

  it('flags a client created in a form it cannot rewrite', async () => {
    const tmp = await tempDir();
    cleanup = tmp.cleanup;
    const copy = path.join(tmp.dir, 'starter');
    await cp(starter, copy, { recursive: true });
    await writeFile(path.join(copy, 'lib/email.ts'), "import { Resend } from 'resend';\nexport function client() {\n  return new Resend(\n    process.env.RESEND_API_KEY,\n  );\n}\n");
    const report = await inspectTemplate(copy);
    expect(report.status).toBe('unsupported');
    expect(report.pending.map((p) => p.id)).toEqual(expect.arrayContaining(['email.instantiation.lib/email.ts:3', 'email.client.missing']));
  });
});
