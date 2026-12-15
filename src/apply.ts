import { cp, mkdir, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { CloneToDemoError, ExitCode } from './errors.js';
import { SKIPPED_DIRS, exists, isCredentialFile, isDirectory } from './fsutil.js';
import { applyPatchToDirectory } from './diff.js';
import { planDemo } from './plan.js';
import { SCHEMA_VERSION, TOOL_NAME } from './version.js';

export interface ApplyResult {
  schemaVersion: string;
  tool: string;
  command: 'apply';
  template: string;
  copy: string;
  files: Array<{ path: string; change: 'added' | 'modified' }>;
  notCopied: string[];
  scripts: { demo: string; reset: string } | null;
}

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Copies a template into a new, empty directory and applies the demo patch there.
 * The template itself is never modified. node_modules, build output, .git and credential
 * files (.env, .env.local, keys) are not copied.
 */
export async function applyToCopy(templatePath: string, destination: string, patchFile?: string): Promise<ApplyResult> {
  const source = path.resolve(templatePath);
  const dest = path.resolve(destination);
  if (!(await isDirectory(source))) {
    throw new CloneToDemoError('TEMPLATE_NOT_FOUND', `Template directory not found: ${templatePath}`, ExitCode.USAGE);
  }
  const realSource = await realpath(source);
  if (await exists(dest)) {
    if (!(await isDirectory(dest)) || (await readdir(dest)).length > 0) {
      throw new CloneToDemoError('DESTINATION_NOT_EMPTY', `Destination ${destination} exists and is not an empty directory`, ExitCode.USAGE, 'CloneToDemo only patches disposable copies. Choose a new directory.');
    }
  }
  const destParent = await realpath(path.dirname(dest)).catch(() => path.dirname(dest));
  const realDest = path.join(destParent, path.basename(dest));
  if (isInside(realDest, realSource) || isInside(realSource, realDest)) {
    throw new CloneToDemoError('DESTINATION_OVERLAPS', 'The copy must be outside the template and must not contain it', ExitCode.USAGE);
  }

  let patch: string;
  let scripts: ApplyResult['scripts'] = null;
  if (patchFile) {
    patch = await readFile(path.resolve(patchFile), 'utf8');
  } else {
    const plan = await planDemo(source);
    patch = plan.patch;
    scripts = plan.scripts;
  }

  const notCopied: string[] = [];
  await mkdir(dest, { recursive: true });
  await cp(source, dest, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (src) => {
      const rel = path.relative(source, src);
      if (rel === '') return true;
      const name = path.basename(src);
      if (rel.split(path.sep).some((part) => SKIPPED_DIRS.has(part))) return false;
      if (isCredentialFile(name)) {
        notCopied.push(rel.split(path.sep).join('/'));
        return false;
      }
      return true;
    },
  });

  const files = await applyPatchToDirectory(dest, patch);
  if (!scripts) {
    const demoScript = /npm run (\S+)\s+\(reset data: npm run (\S+)\)/.exec(patch);
    scripts = demoScript ? { demo: demoScript[1] as string, reset: demoScript[2] as string } : null;
  }
  return { schemaVersion: SCHEMA_VERSION, tool: TOOL_NAME, command: 'apply', template: templatePath, copy: dest, files, notCopied, scripts };
}
