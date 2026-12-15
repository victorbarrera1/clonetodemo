#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { applyToCopy, type ApplyResult } from './apply.js';
import { checkCopy, type CheckReport } from './check.js';
import { CloneToDemoError, ExitCode, type ExitCodeValue } from './errors.js';
import { inspectTemplate, type InspectReport, type PendingAdaptation } from './inspect.js';
import { planDemo, type PlanResult } from './plan.js';
import { SCHEMA_VERSION, TOOL_NAME, TOOL_VERSION } from './version.js';

const HELP = `clonetodemo ${TOOL_VERSION}
Turn a compatible Next.js + Resend template into a local demo with fictitious users
and a local mailbox, as a patch you can review before applying it.

Usage
  clonetodemo inspect <template> [--json]
  clonetodemo plan <template> [--out demo.patch] [--json]
  clonetodemo apply <template> --into <new-dir> [--patch demo.patch] [--json]
  clonetodemo check <patched-copy> [--install] [--invite-path /api/invitations]
                    [--invite-field email] [--json]

Commands
  inspect   Read package.json, .env.example and the email client setup. Credential files
            (.env, .env.local, keys) are listed by name and never opened.
  plan      Produce a unified diff (git apply compatible) that adds "npm run demo", resettable
            demo data, a mail adapter and a local mailbox. Without --out the patch goes to stdout.
  apply     Copy the template into a new empty directory and apply the patch there.
            The template itself is never modified.
  check     Start the patched copy twice: send a fictitious invitation, find it in the local
            mailbox, restart and confirm the data is back to the seed with an empty mailbox.
            --install runs npm ci first; it is the only step that downloads anything.

Options
  --json        Versioned JSON on stdout (schemaVersion "${SCHEMA_VERSION}")
  -h, --help    Show this help
  -v, --version Show the version

Exit codes
  0 ok   1 check failed   2 usage error   3 unsupported template
  4 supported with pending adaptations   5 file system error
`;

type Out = { json: boolean };

function print(line = ''): void {
  process.stdout.write(`${line}\n`);
}
function info(line = ''): void {
  process.stderr.write(`${line}\n`);
}

function pendingLines(pending: PendingAdaptation[]): string[] {
  return pending.map((item) => {
    const where = item.file ? ` (${item.file}${item.line ? `:${item.line}` : ''})` : '';
    const tag = item.blocking ? 'blocking' : 'pending';
    return `  - [${tag}] ${item.reason}${where}\n      ${item.suggestion}`;
  });
}

function statusExit(status: 'supported' | 'partial' | 'unsupported'): ExitCodeValue {
  if (status === 'unsupported') return ExitCode.UNSUPPORTED;
  if (status === 'partial') return ExitCode.PARTIAL;
  return ExitCode.OK;
}

function renderInspect(report: InspectReport): void {
  print(`Template: ${report.template}`);
  print(`Status:   ${report.status}`);
  print(`Framework: ${report.framework ? `Next.js ${report.framework.version}` : 'not found'} · ${report.language} · router: ${report.router.kind}${report.router.dir ? ` (${report.router.dir})` : ''}`);
  print(`Email:    ${report.emailProvider ? `${report.emailProvider.package} ${report.emailProvider.version}${report.emailProvider.supported ? '' : ' (no adapter yet)'}` : 'none found'}`);
  for (const client of report.emailClients) print(`  client  ${client.file}:${client.line}  ${client.identifier} = new ${client.className}(${client.argsSource})`);
  for (const usage of report.emailUsages) print(`  sends   ${usage.file}:${usage.line}  ${usage.identifier}.${usage.method}${usage.supported ? '' : ' (not handled)'}`);
  if (report.envExample.file) {
    print(`Env:      ${report.envExample.file}`);
    for (const variable of report.envExample.variables) print(`  ${variable.name.padEnd(26)} ${variable.classification}`);
  }
  if (report.dataStore) print(`Data:     JSON file from ${report.dataStore.envVar}, reset from demo/seed.json on every start`);
  print(`Script:   npm run ${report.scripts.demoName}${report.scripts.conflict ? ' ("demo" already exists)' : ''}`);
  if (report.credentialFilesSkipped.length) print(`Skipped credential files (not opened): ${report.credentialFilesSkipped.join(', ')}`);
  if (report.supported.length) {
    print('Detected:');
    for (const item of report.supported) print(`  ✓ ${item.message}`);
  }
  if (report.pending.length) {
    print('Pending adaptations:');
    for (const line of pendingLines(report.pending)) print(line);
  }
}

function renderPlan(result: PlanResult, out: string | undefined): void {
  const write = out ? print : info;
  write(`Plan for ${result.template} (${result.status})`);
  for (const file of result.files) write(`  ${file.change === 'added' ? 'A' : 'M'} ${file.path.padEnd(42)} ${file.purpose}`);
  if (result.pending.length) {
    write('Pending adaptations (not handled by the patch):');
    for (const line of pendingLines(result.pending)) write(line);
  }
  if (out) {
    print(`Patch written to ${out}. Review it, then apply it in a copy:`);
    print(`  clonetodemo apply ${result.template} --into ../demo-copy --patch ${out}`);
  }
}

function renderApply(result: ApplyResult): void {
  print(`Copied ${result.template} to ${result.copy} and applied the patch.`);
  for (const file of result.files) print(`  ${file.change === 'added' ? 'A' : 'M'} ${file.path}`);
  if (result.notCopied.length) print(`Not copied: ${result.notCopied.join(', ')}`);
  print('Next:');
  const rel = path.relative(process.cwd(), result.copy);
  const dir = rel && !rel.startsWith('..') ? rel : result.copy;
  print(`  cd ${dir} && npm ci        # the only step that downloads`);
  print(`  npm run ${result.scripts?.demo ?? 'demo'}               # no network, no API keys`);
  print(`  clonetodemo check ${dir}   # automated check of invite, mailbox and reset`);
}

function renderCheck(report: CheckReport): void {
  if (report.install.ran) print(`install: npm ci finished in ${((report.install.ms ?? 0) / 1000).toFixed(1)} s`);
  for (const step of report.steps) print(`${step.ok ? '✓' : '✗'} ${step.id.padEnd(22)} ${step.detail}`);
  const first = report.boots[0];
  if (first?.invite) print(`invitation: ${first.invite.to} → ${first.invite.messageId ?? 'no message id'}`);
  const blocked = new Map<string, string>();
  for (const bootReport of report.boots) {
    for (const item of bootReport.blockedConnections) blocked.set(`${item.host}:${item.port ?? ''}`, item.note ?? 'unknown, review it');
  }
  if (blocked.size) {
    print('Blocked outgoing connections:');
    for (const [target, note] of blocked) print(`  ${target}  ${note}`);
  } else {
    print('Blocked outgoing connections: none');
  }
  print(report.ok ? 'Result: demo works offline and resets on restart.' : 'Result: check failed.');
}

async function run(argv: string[]): Promise<ExitCodeValue> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      json: { type: 'boolean', default: false },
      format: { type: 'string' },
      out: { type: 'string', short: 'o' },
      into: { type: 'string' },
      patch: { type: 'string' },
      install: { type: 'boolean', default: false },
      'invite-path': { type: 'string' },
      'invite-field': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
    },
  });
  const out: Out = { json: values.json === true || values.format === 'json' };
  if (values.format !== undefined && values.format !== 'json' && values.format !== 'human') {
    throw new CloneToDemoError('BAD_OPTION', `--format must be "human" or "json"`, ExitCode.USAGE);
  }
  if (values.version) {
    print(TOOL_VERSION);
    return ExitCode.OK;
  }
  const [command, target, ...extra] = positionals;
  if (values.help || !command) {
    print(HELP);
    return command || values.help ? ExitCode.OK : ExitCode.USAGE;
  }
  if (!target) throw new CloneToDemoError('MISSING_ARGUMENT', `${command} needs a directory`, ExitCode.USAGE, `See: clonetodemo --help`);
  if (extra.length) throw new CloneToDemoError('UNEXPECTED_ARGUMENT', `Unexpected argument: ${extra[0]}`, ExitCode.USAGE);

  switch (command) {
    case 'inspect': {
      const report = await inspectTemplate(target);
      if (out.json) print(JSON.stringify(report, null, 2));
      else renderInspect(report);
      return statusExit(report.status);
    }
    case 'plan': {
      const result = await planDemo(target);
      if (values.out) {
        await writeFile(values.out, result.patch).catch((error: Error) => {
          throw new CloneToDemoError('WRITE_FAILED', `Could not write ${values.out}: ${error.message}`, ExitCode.IO);
        });
      }
      if (out.json) {
        const { patch, ...rest } = result;
        print(JSON.stringify(values.out ? { ...rest, patchFile: path.resolve(values.out) } : { ...rest, patch }, null, 2));
      } else {
        renderPlan(result, values.out);
        if (!values.out) process.stdout.write(result.patch);
      }
      return statusExit(result.status);
    }
    case 'apply': {
      if (!values.into) throw new CloneToDemoError('MISSING_OPTION', 'apply needs --into <new-dir>', ExitCode.USAGE, 'The patch is only applied to a new, disposable copy.');
      const result = await applyToCopy(target, values.into, values.patch);
      if (out.json) print(JSON.stringify(result, null, 2));
      else renderApply(result);
      return ExitCode.OK;
    }
    case 'check': {
      const options: Parameters<typeof checkCopy>[1] = { install: values.install === true, log: (line) => info(`[check] ${line}`) };
      if (values['invite-path']) options.invitePath = values['invite-path'];
      if (values['invite-field']) options.inviteField = values['invite-field'];
      const report = await checkCopy(target, options);
      if (out.json) print(JSON.stringify(report, null, 2));
      else renderCheck(report);
      return report.ok ? ExitCode.OK : ExitCode.CHECK_FAILED;
    }
    default:
      throw new CloneToDemoError('UNKNOWN_COMMAND', `Unknown command: ${command}`, ExitCode.USAGE, 'Commands: inspect, plan, apply, check');
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const wantsJson = argv.includes('--json') || argv.join(' ').includes('--format json') || argv.includes('--format=json');
  try {
    process.exitCode = await run(argv);
  } catch (error) {
    const known = error instanceof CloneToDemoError;
    const isArgError = (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
    const code = known ? error.code : isArgError ? 'BAD_ARGUMENTS' : 'INTERNAL_ERROR';
    const exitCode = known ? error.exitCode : isArgError ? ExitCode.USAGE : ExitCode.IO;
    const message = (error as Error).message;
    const hint = known ? error.hint : isArgError ? 'See: clonetodemo --help' : undefined;
    if (wantsJson) {
      print(JSON.stringify({ schemaVersion: SCHEMA_VERSION, tool: TOOL_NAME, error: { code, message, ...(hint ? { hint } : {}) } }, null, 2));
    } else {
      info(`clonetodemo: ${message}`);
      if (hint) info(`hint: ${hint}`);
    }
    process.exitCode = exitCode;
  }
}

void main();
