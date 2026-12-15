import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const starter = path.join(repoRoot, 'examples', 'starter');
export const partialSaas = path.join(repoRoot, 'examples', 'partial-saas');
export const nodemailerApp = path.join(repoRoot, 'examples', 'nodemailer-app');
export const srcLayout = path.join(repoRoot, 'test', 'fixtures', 'src-layout');
export const cliPath = path.join(repoRoot, 'dist', 'cli.js');
export const mcpPath = path.join(repoRoot, 'dist', 'mcp.js');

/** Creates a temporary directory and returns it with a cleanup function. */
export async function tempDir(prefix = 'clonetodemo-test-'): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}
