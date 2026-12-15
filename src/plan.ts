import path from 'node:path';
import { CloneToDemoError, ExitCode } from './errors.js';
import { exists, readTextFile } from './fsutil.js';
import { renderFileDiff, type FileChange } from './diff.js';
import { inspectTemplate, type EmailClientSite, type InspectReport, type PendingAdaptation, type TemplateStatus } from './inspect.js';
import { OFFLINE_GUARD_SOURCE } from './guard.js';
import {
  demoReadmeSource,
  localMailboxSource,
  mailAdapterSource,
  mailboxPageSource,
  mailboxRouteSource,
  moduleSpecifier,
  runScriptSource,
  seedSource,
  type GenerationContext,
} from './templates.js';
import { SCHEMA_VERSION, TOOL_NAME, TOOL_VERSION } from './version.js';

export interface PlannedFile {
  path: string;
  change: 'added' | 'modified';
  purpose: string;
}

export interface PlanResult {
  schemaVersion: string;
  tool: string;
  command: 'plan';
  template: string;
  status: Exclude<TemplateStatus, 'unsupported'>;
  scripts: { demo: string; reset: string };
  files: PlannedFile[];
  pending: PendingAdaptation[];
  patch: string;
}

function detectIndent(json: string): number | string {
  const m = /\n([ \t]+)"/.exec(json);
  if (!m) return 2;
  const indent = m[1] as string;
  return indent.includes('\t') ? '\t' : indent.length;
}

/** Wraps the constructor call so demo mode can swap the client. Keeps the rest of the line as is. */
export function wrapInstantiation(site: EmailClientSite): string {
  const line = site.statement;
  const start = line.indexOf(`new ${site.className}`);
  const end = line.lastIndexOf(')');
  if (start < 0 || end < start) {
    throw new CloneToDemoError('REWRITE_FAILED', `Cannot rewrite ${site.file}:${site.line}`, ExitCode.UNSUPPORTED);
  }
  const call = line.slice(start, end + 1);
  return `${line.slice(0, start)}createDemoAwareClient(() => ${call})${line.slice(end + 1)}`;
}

/** Inserts an import after the last top-level import statement (or at the top). */
export function addImport(source: string, importLine: string): string {
  const lines = source.split('\n');
  let insertAt = 0;
  // Keep directives such as 'use server' first.
  while (insertAt < lines.length && /^\s*['"]use (server|client|strict)['"];?\s*$/.test(lines[insertAt] as string)) insertAt += 1;
  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i] as string;
    if (/^\s*import\s+['"][^'"]+['"];?\s*$/.test(text) || /\bfrom\s+['"][^'"]+['"];?\s*$/.test(text)) insertAt = i + 1;
  }
  lines.splice(insertAt, 0, importLine);
  return lines.join('\n');
}

function gitignoreChange(current: string | null): FileChange {
  const block = '# CloneToDemo demo state (mailbox, data copy, network log)\n.demo/\n';
  if (current === null) return { path: '.gitignore', oldText: null, newText: block };
  if (/^\.demo\/?\s*$/m.test(current)) return { path: '.gitignore', oldText: current, newText: current };
  const separator = current.endsWith('\n') || current === '' ? '' : '\n';
  return { path: '.gitignore', oldText: current, newText: `${current}${separator}\n${block}` };
}

function preamble(report: InspectReport, files: PlannedFile[], scripts: PlanResult['scripts']): string {
  const lines = [
    `# CloneToDemo ${TOOL_VERSION} demo patch (schema ${SCHEMA_VERSION})`,
    `# Template status: ${report.status}`,
    `# Review it, then apply it to a disposable copy:`,
    `#   clonetodemo apply <template> --into <new-empty-dir> --patch demo.patch`,
    `# or, inside a throwaway git checkout: git apply demo.patch`,
    `# Start the demo with: npm run ${scripts.demo}   (reset data: npm run ${scripts.reset})`,
    `#`,
    `# Files:`,
    ...files.map((f) => `#   ${f.change === 'added' ? 'A' : 'M'} ${f.path} - ${f.purpose}`),
  ];
  if (report.pending.length > 0) {
    lines.push('#', '# Pending adaptations (not handled by this patch):');
    for (const p of report.pending) lines.push(`#   - ${p.reason}${p.file ? ` (${p.file}${p.line ? `:${p.line}` : ''})` : ''}`);
  }
  return lines.join('\n') + '\n\n';
}

/** Plans the demo-mode patch for a template. Throws UNSUPPORTED when a blocking item is pending. */
export async function planDemo(templatePath: string, existingReport?: InspectReport): Promise<PlanResult> {
  const report = existingReport ?? (await inspectTemplate(templatePath));
  const root = path.resolve(templatePath);
  if (report.status === 'unsupported') {
    const blocking = report.pending.filter((p) => p.blocking).map((p) => p.reason);
    throw new CloneToDemoError('TEMPLATE_UNSUPPORTED', `Template not supported: ${blocking.join('; ')}`, ExitCode.UNSUPPORTED, 'Run `clonetodemo inspect` for details and docs/SUPPORTED-PATTERNS.md for the supported layout.');
  }
  const firstClient = report.emailClients[0];
  if (!firstClient || !report.router.dir) {
    throw new CloneToDemoError('TEMPLATE_UNSUPPORTED', 'No email client or App Router found', ExitCode.UNSUPPORTED);
  }

  const vars = report.envExample.variables;
  const ofKind = (kind: string) => vars.filter((v) => v.classification === kind).map((v) => v.name);
  const providerSecretVars = [...new Set(['RESEND_API_KEY', ...ofKind('mail-provider-secret')])];
  const scriptName = report.scripts.demoName;
  const resetScriptName = `${scriptName}:reset`;
  const ctx: GenerationContext = {
    routerDir: report.router.dir,
    adapterDir: `${path.posix.dirname(firstClient.file)}/clonetodemo`.replace(/^\.\//, ''),
    dataEnvVar: report.dataStore?.envVar ?? null,
    providerSecretVars,
    senderVars: ofKind('mail-sender'),
    appUrlVars: ofKind('app-url'),
    localSecretVars: ofKind('local-secret'),
    scriptName,
    resetScriptName,
  };

  const changes: Array<FileChange & { purpose: string }> = [];

  // package.json scripts
  const pkgText = await readTextFile(path.join(root, 'package.json'));
  const pkg = JSON.parse(pkgText) as { scripts?: Record<string, string> };
  pkg.scripts = { ...(pkg.scripts ?? {}), [scriptName]: 'node demo/run.mjs', [resetScriptName]: 'node demo/run.mjs --reset-only' };
  const pkgNew = JSON.stringify(pkg, null, detectIndent(pkgText)) + (pkgText.endsWith('\n') ? '\n' : '');
  changes.push({ path: 'package.json', oldText: pkgText, newText: pkgNew, purpose: `adds "${scriptName}" and "${resetScriptName}" scripts` });

  // Email client files
  const byFile = new Map<string, EmailClientSite[]>();
  for (const site of report.emailClients) byFile.set(site.file, [...(byFile.get(site.file) ?? []), site]);
  for (const [file, sites] of byFile) {
    const original = await readTextFile(path.join(root, file));
    const lines = original.split('\n');
    for (const site of sites) {
      if (lines[site.line - 1] !== site.statement) {
        throw new CloneToDemoError('TEMPLATE_CHANGED', `${file} changed while planning`, ExitCode.IO);
      }
      lines[site.line - 1] = wrapInstantiation(site);
    }
    const specifier = moduleSpecifier(file, `${ctx.adapterDir}/mail-adapter`);
    const updated = addImport(lines.join('\n'), `import { createDemoAwareClient } from '${specifier}';`);
    changes.push({ path: file, oldText: original, newText: updated, purpose: 'creates the email client through the demo-aware factory' });
  }

  changes.push(
    { path: `${ctx.adapterDir}/mail-adapter.ts`, oldText: null, newText: mailAdapterSource(), purpose: 'demo-aware email client factory (production path unchanged)' },
    { path: `${ctx.adapterDir}/local-mailbox.ts`, oldText: null, newText: localMailboxSource(), purpose: 'file-based mailbox, refuses to run outside demo mode' },
    { path: `${ctx.routerDir}/demo/mailbox/page.tsx`, oldText: null, newText: mailboxPageSource(ctx), purpose: 'mailbox page, 404 outside demo mode' },
    { path: `${ctx.routerDir}/api/demo/mailbox/route.ts`, oldText: null, newText: mailboxRouteSource(ctx), purpose: 'mailbox JSON, 404 outside demo mode' },
    { path: 'demo/run.mjs', oldText: null, newText: runScriptSource(ctx), purpose: 'resets demo data and starts next dev in demo mode' },
    { path: 'demo/offline-guard.cjs', oldText: null, newText: OFFLINE_GUARD_SOURCE, purpose: 'blocks non-local network connections during the demo' },
  );
  if (ctx.dataEnvVar) changes.push({ path: 'demo/seed.json', oldText: null, newText: seedSource(), purpose: 'fictitious team and users restored on every start' });
  changes.push({ path: 'demo/README.md', oldText: null, newText: demoReadmeSource(ctx), purpose: 'how to start, reset, stop and remove the demo mode' });

  const gitignorePath = path.join(root, '.gitignore');
  const gitignore = gitignoreChange((await exists(gitignorePath)) ? await readTextFile(gitignorePath) : null);
  if (gitignore.oldText !== gitignore.newText) changes.push({ ...gitignore, purpose: 'ignores the .demo/ state folder' });

  const files: PlannedFile[] = changes.map((c) => ({ path: c.path, change: c.oldText === null ? 'added' : 'modified', purpose: c.purpose }));
  const scripts = { demo: scriptName, reset: resetScriptName };
  const body = changes.map((c) => renderFileDiff(c)).join('');

  return {
    schemaVersion: SCHEMA_VERSION,
    tool: TOOL_NAME,
    command: 'plan',
    template: templatePath,
    status: report.status,
    scripts,
    files,
    pending: report.pending,
    patch: preamble(report, files, scripts) + body,
  };
}
