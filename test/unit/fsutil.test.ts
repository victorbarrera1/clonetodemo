import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isCredentialFile, readTextFile, walkTemplate } from '../../src/fsutil.js';
import { tempDir } from '../helpers/paths.js';

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => cleanup?.());

describe('credential files', () => {
  it('treats .env files as credentials but keeps example files readable', () => {
    for (const name of ['.env', '.env.local', '.env.production', '.env.development.local', 'key.pem', 'credentials.json', '.npmrc']) {
      expect(isCredentialFile(name), name).toBe(true);
    }
    for (const name of ['.env.example', '.env.sample', '.env.template', 'package.json', 'env.ts']) {
      expect(isCredentialFile(name), name).toBe(false);
    }
  });

  it('refuses to read a credential file even when asked directly', async () => {
    const tmp = await tempDir();
    cleanup = tmp.cleanup;
    const file = path.join(tmp.dir, '.env.local');
    await writeFile(file, 'RESEND_API_KEY=re_live_canary');
    await expect(readTextFile(file)).rejects.toThrow(/Refusing to read credential file/);
  });
});

describe('walkTemplate', () => {
  it('skips node_modules, .next and .git and lists credential files by name only', async () => {
    const tmp = await tempDir();
    cleanup = tmp.cleanup;
    for (const dir of ['node_modules/x', '.next', '.git', 'app']) await mkdir(path.join(tmp.dir, dir), { recursive: true });
    await writeFile(path.join(tmp.dir, 'node_modules/x/index.js'), '');
    await writeFile(path.join(tmp.dir, '.next/build.js'), '');
    await writeFile(path.join(tmp.dir, '.git/HEAD'), '');
    await writeFile(path.join(tmp.dir, 'app/page.tsx'), '');
    await writeFile(path.join(tmp.dir, '.env.local'), 'SECRET=1');
    await writeFile(path.join(tmp.dir, '.env.example'), 'SECRET=');
    const result = await walkTemplate(tmp.dir);
    expect(result.files).toEqual(['.env.example', 'app/page.tsx']);
    expect(result.credentialFiles).toEqual(['.env.local']);
  });

  it('stops at the file limit and says so', async () => {
    const tmp = await tempDir();
    cleanup = tmp.cleanup;
    for (let i = 0; i < 5; i += 1) await writeFile(path.join(tmp.dir, `f${i}.ts`), '');
    const result = await walkTemplate(tmp.dir, 3);
    expect(result.files).toHaveLength(3);
    expect(result.truncated).toBe(true);
  });
});
