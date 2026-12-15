import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/** Directories that never contain template sources and must never be copied or scanned. */
export const SKIPPED_DIRS = new Set([
  'node_modules',
  '.next',
  '.git',
  '.demo',
  'dist',
  'build',
  'out',
  'coverage',
  '.vercel',
  '.turbo',
  '.cache',
]);

/** Example env files are documentation and can be read. Every other .env* file may hold real secrets. */
export const ENV_EXAMPLE_FILES = ['.env.example', '.env.sample', '.env.template'];

const CREDENTIAL_NAME = /^(\.env(\..*)?|.*\.pem|.*\.key|.*\.p12|credentials\.json|service-account.*\.json|\.npmrc|\.netrc)$/i;

/** True for files CloneToDemo refuses to open or copy. */
export function isCredentialFile(name: string): boolean {
  if (ENV_EXAMPLE_FILES.includes(name)) return false;
  return CREDENTIAL_NAME.test(name);
}

export const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);

export interface WalkResult {
  /** Relative POSIX paths of regular files, sorted. Credential files are excluded. */
  files: string[];
  /** Relative POSIX paths of credential files that were seen but not opened. */
  credentialFiles: string[];
  truncated: boolean;
}

export const MAX_FILES = 5000;

/** Walks a template without following symlinks and without entering skipped directories. */
export async function walkTemplate(root: string, maxFiles = MAX_FILES): Promise<WalkResult> {
  const files: string[] = [];
  const credentialFiles: string[] = [];
  let truncated = false;

  async function visit(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const absolute = path.join(dir, entry.name);
      const relative = toPosix(path.relative(root, absolute));
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (SKIPPED_DIRS.has(entry.name)) continue;
        await visit(absolute);
      } else if (entry.isFile()) {
        if (isCredentialFile(entry.name)) {
          credentialFiles.push(relative);
          continue;
        }
        if (files.length >= maxFiles) {
          truncated = true;
          continue;
        }
        files.push(relative);
      }
    }
  }

  await visit(root);
  return { files, credentialFiles, truncated };
}

export function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

export async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await lstat(p)).isDirectory();
  } catch {
    return false;
  }
}

export async function exists(p: string): Promise<boolean> {
  try {
    await lstat(p);
    return true;
  } catch {
    return false;
  }
}

/** Reads a text file, refusing credential files by name as a last line of defense. */
export async function readTextFile(p: string): Promise<string> {
  if (isCredentialFile(path.basename(p))) {
    throw new Error(`Refusing to read credential file ${path.basename(p)}`);
  }
  return readFile(p, 'utf8');
}
