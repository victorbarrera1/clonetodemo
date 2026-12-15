import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cliPath, nodemailerApp, partialSaas, starter, tempDir } from '../helpers/paths.js';

function cli(...args: string[]): { code: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

let work = '';
let cleanup: () => Promise<void> = async () => {};
beforeAll(async () => {
  const t = await tempDir('clonetodemo-cli-');
  work = t.dir;
  cleanup = t.cleanup;
});
afterAll(async () => cleanup());

describe('clonetodemo CLI', () => {
  it('prints help and version', () => {
    const help = cli('--help');
    expect(help.code).toBe(0);
    expect(help.stdout).toContain('clonetodemo plan <template> [--out demo.patch]');
    expect(help.stdout).toContain('Exit codes');
    expect(cli('--version').stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('exits 2 without a command', () => {
    expect(cli().code).toBe(2);
  });

  it('inspect --json follows schema 1 and maps status to the exit code', () => {
    const supported = cli('inspect', starter, '--json');
    expect(supported.code).toBe(0);
    const report = JSON.parse(supported.stdout);
    expect(report).toMatchObject({ schemaVersion: '1', tool: 'clonetodemo', command: 'inspect', status: 'supported' });
    expect(cli('inspect', partialSaas, '--json').code).toBe(4);
    expect(cli('inspect', nodemailerApp, '--format', 'json').code).toBe(3);
  });

  it('inspect prints a readable summary', () => {
    const result = cli('inspect', starter);
    expect(result.stdout).toContain('Status:   supported');
    expect(result.stdout).toContain('lib/email.ts:3');
  });

  it('plan writes the patch to stdout, or to --out with the summary on stdout', async () => {
    const piped = cli('plan', starter);
    expect(piped.code).toBe(0);
    expect(piped.stdout.startsWith('# CloneToDemo')).toBe(true);
    expect(piped.stdout).toContain('diff --git a/lib/email.ts b/lib/email.ts');
    expect(piped.stderr).toContain('Plan for');

    const out = path.join(work, 'demo.patch');
    const written = cli('plan', starter, '--out', out);
    expect(written.code).toBe(0);
    expect(written.stdout).toContain(`Patch written to ${out}`);
    expect(await readFile(out, 'utf8')).toBe(piped.stdout);

    const json = JSON.parse(cli('plan', starter, '--out', out, '--json').stdout);
    expect(json.patchFile).toBe(out);
    expect(json.patch).toBeUndefined();
  });

  it('plan refuses an unsupported template with exit 3', () => {
    const result = cli('plan', nodemailerApp);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain('Template not supported');
    expect(result.stdout).toBe('');
  });

  it('apply needs --into and refuses a non-empty destination', () => {
    expect(cli('apply', starter).code).toBe(2);
    const copy = path.join(work, 'copy');
    const first = cli('apply', starter, '--into', copy, '--json');
    expect(first.code).toBe(0);
    expect(JSON.parse(first.stdout)).toMatchObject({ command: 'apply', scripts: { demo: 'demo', reset: 'demo:reset' } });
    const again = cli('apply', starter, '--into', copy, '--json');
    expect(again.code).toBe(2);
    expect(JSON.parse(again.stdout).error.code).toBe('DESTINATION_NOT_EMPTY');
  });

  it('check refuses an unpatched directory and a copy without dependencies', () => {
    const unpatched = cli('check', starter, '--json');
    expect(unpatched.code).toBe(2);
    expect(JSON.parse(unpatched.stdout).error.code).toBe('NOT_PATCHED');
    const copy = path.join(work, 'copy');
    const missing = cli('check', copy);
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain('--install');
  });

  it('reports unknown options as usage errors', () => {
    const result = cli('inspect', starter, '--nope');
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('hint: See: clonetodemo --help');
  });
});
