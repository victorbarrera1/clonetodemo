import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyToCopy } from '../../src/apply.js';
import { planDemo } from '../../src/plan.js';
import { partialSaas, srcLayout, starter, tempDir } from '../helpers/paths.js';

let cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups) await c();
  cleanups = [];
});
async function tmp(): Promise<string> {
  const t = await tempDir();
  cleanups.push(t.cleanup);
  return t.dir;
}

async function hashTree(dir: string): Promise<string> {
  const hash = createHash('sha256');
  async function visit(d: string): Promise<void> {
    for (const entry of (await readdir(d, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) await visit(p);
      else hash.update(path.relative(dir, p)).update(await readFile(p));
    }
  }
  await visit(dir);
  return hash.digest('hex');
}

describe('plan output is accepted by git apply', () => {
  for (const [name, template] of [['starter', starter], ['src-layout', srcLayout], ['partial-saas', partialSaas]] as const) {
    it(`git apply --check accepts the ${name} patch`, async () => {
      const dir = await tmp();
      const copy = path.join(dir, 'copy');
      await cp(template, copy, { recursive: true });
      execFileSync('git', ['init', '-q'], { cwd: copy });
      const patchFile = path.join(dir, 'demo.patch');
      await writeFile(patchFile, (await planDemo(template)).patch);
      execFileSync('git', ['apply', '--check', patchFile], { cwd: copy });
      execFileSync('git', ['apply', patchFile], { cwd: copy });
      execFileSync('git', ['apply', '-R', '--check', patchFile], { cwd: copy });
    });
  }
});

describe('applyToCopy', () => {
  it('patches a disposable copy, leaves the template untouched and does not copy credentials', async () => {
    const dir = await tmp();
    const template = path.join(dir, 'template');
    await cp(starter, template, { recursive: true });
    await writeFile(path.join(template, '.env.local'), 'RESEND_API_KEY=re_live_CANARY\n');
    await mkdir(path.join(template, 'node_modules', 'x'), { recursive: true });
    await writeFile(path.join(template, 'node_modules', 'x', 'index.js'), '');
    const before = await hashTree(template);

    const copy = path.join(dir, 'copy');
    const result = await applyToCopy(template, copy);
    expect(await hashTree(template)).toBe(before);
    expect(result.notCopied).toEqual(['.env.local']);
    expect(result.scripts).toEqual({ demo: 'demo', reset: 'demo:reset' });
    expect(result.files).toHaveLength(11);
    const entries = await readdir(copy);
    expect(entries).not.toContain('.env.local');
    expect(entries).not.toContain('node_modules');
    expect(entries).toContain('.env.example');
    const pkg = JSON.parse(await readFile(path.join(copy, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['demo']).toBe('node demo/run.mjs');
    expect(await readFile(path.join(copy, 'lib/email.ts'), 'utf8')).toContain('createDemoAwareClient(() => new Resend(');
  });

  it('applies a reviewed patch file instead of planning again', async () => {
    const dir = await tmp();
    const patchFile = path.join(dir, 'demo.patch');
    await writeFile(patchFile, (await planDemo(starter)).patch);
    const result = await applyToCopy(starter, path.join(dir, 'copy'), patchFile);
    expect(result.scripts).toEqual({ demo: 'demo', reset: 'demo:reset' });
  });

  it('refuses a destination that is not empty', async () => {
    const dir = await tmp();
    await writeFile(path.join(dir, 'x'), '');
    await expect(applyToCopy(starter, dir)).rejects.toMatchObject({ code: 'DESTINATION_NOT_EMPTY', exitCode: 2 });
  });

  it('refuses to patch inside the template', async () => {
    const dir = await tmp();
    const template = path.join(dir, 'template');
    await cp(starter, template, { recursive: true });
    await expect(applyToCopy(template, path.join(template, 'sub'))).rejects.toMatchObject({ code: 'DESTINATION_OVERLAPS' });
    await expect(applyToCopy(template, template)).rejects.toMatchObject({ code: 'DESTINATION_NOT_EMPTY' });
  });

  it('leaves the copy unpatched when the patch does not apply', async () => {
    const dir = await tmp();
    const template = path.join(dir, 'template');
    await cp(starter, template, { recursive: true });
    const patchFile = path.join(dir, 'demo.patch');
    await writeFile(patchFile, (await planDemo(template)).patch);
    await writeFile(path.join(template, 'lib/email.ts'), "import { Resend } from 'resend';\nconst resend = new Resend('changed');\n");
    const copy = path.join(dir, 'copy');
    await expect(applyToCopy(template, copy, patchFile)).rejects.toMatchObject({ code: 'PATCH_CONFLICT' });
    await expect(readdir(path.join(copy, 'demo'))).rejects.toThrow();
    expect(await readFile(path.join(copy, 'lib/email.ts'), 'utf8')).toContain("new Resend('changed')");
  });
});
