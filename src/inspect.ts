import path from 'node:path';
import { CloneToDemoError, ExitCode } from './errors.js';
import { ENV_EXAMPLE_FILES, SOURCE_EXTENSIONS, exists, isDirectory, readTextFile, walkTemplate } from './fsutil.js';
import { parseEnvExample } from './envfile.js';
import { SCHEMA_VERSION, TOOL_NAME } from './version.js';

export type TemplateStatus = 'supported' | 'partial' | 'unsupported';

export type EnvClassification =
  | 'mail-provider-secret'
  | 'mail-sender'
  | 'app-url'
  | 'local-secret'
  | 'data-file'
  | 'runtime'
  | 'unknown';

export interface EnvVariable {
  name: string;
  classification: EnvClassification;
  /** What the demo sets for this variable. Never an example value copied from the template. */
  demoValue: string | null;
  line: number;
}

export interface EmailClientSite {
  file: string;
  line: number;
  identifier: string;
  className: string;
  /** Full source line of the instantiation, used to build the patch. */
  statement: string;
  /** Source of the constructor arguments, e.g. `process.env.RESEND_API_KEY`. */
  argsSource: string;
}

export interface EmailUsage {
  file: string;
  line: number;
  identifier: string;
  method: string;
  supported: boolean;
}

export interface SupportedPattern {
  id: string;
  message: string;
  file?: string;
  line?: number;
}

export interface PendingAdaptation {
  id: string;
  area: 'framework' | 'router' | 'email' | 'env' | 'data' | 'integration' | 'layout';
  /** Blocking items make the template unsupported: no patch is produced. */
  blocking: boolean;
  reason: string;
  suggestion: string;
  file?: string;
  line?: number;
}

export interface InspectReport {
  schemaVersion: string;
  tool: string;
  command: 'inspect';
  template: string;
  status: TemplateStatus;
  framework: { name: 'next'; version: string } | null;
  language: 'typescript' | 'javascript';
  router: { kind: 'app' | 'pages' | 'none'; dir: string | null };
  emailProvider: { package: string; version: string; supported: boolean } | null;
  emailClients: EmailClientSite[];
  emailUsages: EmailUsage[];
  envExample: { file: string | null; variables: EnvVariable[] };
  dataStore: { kind: 'json-file'; envVar: string } | null;
  scripts: { demoName: string; conflict: boolean };
  credentialFilesSkipped: string[];
  supported: SupportedPattern[];
  pending: PendingAdaptation[];
  scannedFiles: number;
}

/** Email SDKs CloneToDemo recognises. Only Resend has an adapter in this version. */
const EMAIL_PACKAGES: Record<string, { supported: boolean; label: string }> = {
  resend: { supported: true, label: 'Resend' },
  nodemailer: { supported: false, label: 'Nodemailer (SMTP)' },
  '@sendgrid/mail': { supported: false, label: 'SendGrid' },
  postmark: { supported: false, label: 'Postmark' },
  'mailgun.js': { supported: false, label: 'Mailgun' },
  '@aws-sdk/client-ses': { supported: false, label: 'Amazon SES' },
  '@aws-sdk/client-sesv2': { supported: false, label: 'Amazon SES v2' },
  'mailtrap': { supported: false, label: 'Mailtrap' },
};

/** Other paid or remote integrations that a demo cannot run without a local substitute. */
const INTEGRATION_PACKAGES: Record<string, string> = {
  stripe: 'Stripe payments',
  '@supabase/supabase-js': 'Supabase',
  pg: 'PostgreSQL',
  postgres: 'PostgreSQL',
  '@neondatabase/serverless': 'Neon PostgreSQL',
  '@vercel/postgres': 'Vercel Postgres',
  mysql2: 'MySQL',
  mongodb: 'MongoDB',
  mongoose: 'MongoDB',
  '@prisma/client': 'Prisma database client',
  '@clerk/nextjs': 'Clerk authentication',
  openai: 'OpenAI API',
  '@anthropic-ai/sdk': 'Anthropic API',
  twilio: 'Twilio',
  '@upstash/redis': 'Upstash Redis',
  '@vercel/kv': 'Vercel KV',
  '@vercel/blob': 'Vercel Blob',
};

const ENV_PREFIX_HINTS: Array<[RegExp, string]> = [
  [/^STRIPE_/, 'Stripe payments'],
  [/^(DATABASE_URL|POSTGRES_|PG|NEON_)/, 'a remote SQL database'],
  [/^(MONGO|MONGODB_)/, 'MongoDB'],
  [/^(SUPABASE_|NEXT_PUBLIC_SUPABASE_)/, 'Supabase'],
  [/^(OPENAI_|ANTHROPIC_)/, 'an AI API'],
  [/^(CLERK_|NEXT_PUBLIC_CLERK_)/, 'Clerk authentication'],
  [/^(GITHUB_|GOOGLE_|AUTH_GITHUB_|AUTH_GOOGLE_)/, 'an OAuth provider'],
  [/^(SMTP_|SENDGRID_|POSTMARK_|MAILGUN_)/, 'an email provider without adapter'],
];

export const DEMO_SENDER = 'CloneToDemo <demo@example.test>';

function classifyEnv(name: string, value: string, resendArgVars: Set<string>): { classification: EnvClassification; demoValue: string | null } {
  if (name === 'RESEND_API_KEY' || resendArgVars.has(name)) return { classification: 'mail-provider-secret', demoValue: null };
  if (/^(EMAIL_FROM|MAIL_FROM|RESEND_FROM.*|.*_FROM_EMAIL|FROM_EMAIL)$/.test(name)) {
    return { classification: 'mail-sender', demoValue: DEMO_SENDER };
  }
  if (/^(NEXT_PUBLIC_)?(APP|BASE|SITE)_URL$|^(NEXTAUTH|AUTH)_URL$/.test(name)) {
    return { classification: 'app-url', demoValue: 'http://127.0.0.1:${PORT}' };
  }
  if (/^(AUTH|NEXTAUTH|SESSION|JWT|COOKIE)_SECRET$/.test(name)) {
    return { classification: 'local-secret', demoValue: '<random per run>' };
  }
  if (/(^|_)(DATA_FILE|DB_FILE|JSON_DB)(_PATH)?$/.test(name) && /\.json$/i.test(value)) {
    return { classification: 'data-file', demoValue: '.demo/data.json' };
  }
  if (/^(NODE_ENV|PORT|HOSTNAME|NEXT_TELEMETRY_DISABLED)$/.test(name)) {
    return { classification: 'runtime', demoValue: null };
  }
  return { classification: 'unknown', demoValue: null };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}

/**
 * Inspects a template statically. It reads package.json, the example env file and source files.
 * It never reads .env files that may contain real credentials, never runs code and never uses the network.
 */
export async function inspectTemplate(templatePath: string): Promise<InspectReport> {
  const root = path.resolve(templatePath);
  if (!(await isDirectory(root))) {
    throw new CloneToDemoError('TEMPLATE_NOT_FOUND', `Template directory not found: ${templatePath}`, ExitCode.USAGE, 'Pass the path of a cloned project, e.g. ./examples/starter');
  }
  const packagePath = path.join(root, 'package.json');
  if (!(await exists(packagePath))) {
    throw new CloneToDemoError('NO_PACKAGE_JSON', `No package.json in ${templatePath}`, ExitCode.UNSUPPORTED, 'CloneToDemo inspects Node.js projects with a package.json at the root.');
  }
  let pkg: PackageJson;
  try {
    pkg = JSON.parse(await readTextFile(packagePath)) as PackageJson;
  } catch (error) {
    throw new CloneToDemoError('INVALID_PACKAGE_JSON', `package.json is not valid JSON: ${(error as Error).message}`, ExitCode.UNSUPPORTED);
  }
  const deps: Record<string, string> = { ...(pkg.devDependencies ?? {}), ...(pkg.dependencies ?? {}) };

  const supported: SupportedPattern[] = [];
  const pending: PendingAdaptation[] = [];

  // Framework
  const nextVersion = deps['next'];
  const framework = nextVersion ? { name: 'next' as const, version: nextVersion } : null;
  if (framework) supported.push({ id: 'framework.next', message: `Next.js ${framework.version} declared in package.json`, file: 'package.json' });
  else pending.push({ id: 'framework.missing', area: 'framework', blocking: true, reason: 'package.json does not declare next', suggestion: 'CloneToDemo 0.1 supports Next.js templates only.', file: 'package.json' });

  const walk = await walkTemplate(root);
  const fileSet = new Set(walk.files);

  // Language
  const language = fileSet.has('tsconfig.json') ? 'typescript' : 'javascript';
  if (language === 'typescript') supported.push({ id: 'language.typescript', message: 'TypeScript project (tsconfig.json)', file: 'tsconfig.json' });
  else pending.push({ id: 'language.javascript', area: 'framework', blocking: true, reason: 'No tsconfig.json found', suggestion: 'The generated adapter is TypeScript. JavaScript templates are on the roadmap.' });

  // Router
  let router: InspectReport['router'] = { kind: 'none', dir: null };
  for (const dir of ['app', 'src/app']) {
    if (walk.files.some((f) => f.startsWith(`${dir}/`) && /\/(page|layout)\.(tsx|jsx|ts|js)$/.test(f))) {
      router = { kind: 'app', dir };
      break;
    }
  }
  if (router.kind === 'none') {
    for (const dir of ['pages', 'src/pages']) {
      if (walk.files.some((f) => f.startsWith(`${dir}/`))) {
        router = { kind: 'pages', dir };
        break;
      }
    }
  }
  if (router.kind === 'app') supported.push({ id: 'router.app', message: `App Router in ${router.dir}/` });
  else if (router.kind === 'pages') pending.push({ id: 'router.pages', area: 'router', blocking: true, reason: `Pages Router in ${router.dir}/ is not supported yet`, suggestion: 'Add the mailbox page by hand or migrate the page to the App Router.' });
  else pending.push({ id: 'router.none', area: 'router', blocking: true, reason: 'No app/ or pages/ directory with pages', suggestion: 'Point CloneToDemo at the root of a Next.js project.' });

  // Email provider
  let emailProvider: InspectReport['emailProvider'] = null;
  for (const [name, info] of Object.entries(EMAIL_PACKAGES)) {
    const version = deps[name];
    if (!version) continue;
    if (info.supported && !emailProvider) emailProvider = { package: name, version, supported: true };
    if (!info.supported) {
      pending.push({ id: `email.${name}`, area: 'email', blocking: false, reason: `${info.label} (${name}) has no local adapter in this version`, suggestion: 'Route these emails through the Resend client or write an adapter that stores them in .demo/mailbox.', file: 'package.json' });
      if (!emailProvider) emailProvider = { package: name, version, supported: false };
    }
  }
  if (emailProvider?.supported) supported.push({ id: 'email.resend', message: `Resend ${emailProvider.version} declared in package.json`, file: 'package.json' });

  // Other integrations
  for (const [name, label] of Object.entries(INTEGRATION_PACKAGES)) {
    if (deps[name]) {
      pending.push({ id: `integration.${name}`, area: 'integration', blocking: false, reason: `${label} (${name}) needs a local substitute for an offline demo`, suggestion: `Provide a demo implementation of the ${label} calls or a local emulator before running npm run demo.`, file: 'package.json' });
    }
  }

  // Source scan for Resend clients
  const emailClients: EmailClientSite[] = [];
  const emailUsages: EmailUsage[] = [];
  const sources = new Map<string, string>();
  for (const rel of walk.files) {
    if (!SOURCE_EXTENSIONS.has(path.extname(rel))) continue;
    const text = await readTextFile(path.join(root, rel));
    if (text.length > 512 * 1024) continue;
    sources.set(rel, text);
  }

  const resendArgVars = new Set<string>();
  const clientIdentifiers = new Map<string, string>(); // identifier -> defining file
  for (const [rel, text] of sources) {
    const classNames = new Set<string>();
    const importRe = /import\s*\{([^}]*)\}\s*from\s*['"]resend['"]/g;
    for (const m of text.matchAll(importRe)) {
      for (const part of (m[1] ?? '').split(',')) {
        const spec = /^\s*Resend(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*$/.exec(part);
        if (spec) classNames.add(spec[1] ?? 'Resend');
      }
    }
    if (/require\(\s*['"]resend['"]\s*\)/.test(text)) {
      pending.push({ id: `email.require.${rel}`, area: 'email', blocking: false, reason: 'CommonJS require("resend") is not rewritten', suggestion: 'Use an ES import of { Resend } from "resend".', file: rel });
    }
    if (classNames.size === 0) continue;
    const lines = text.split('\n');
    lines.forEach((lineText, index) => {
      for (const className of classNames) {
        if (!new RegExp(`\\bnew\\s+${escapeRegExp(className)}\\s*\\(`).test(lineText)) continue;
        const site = new RegExp(
          `^\\s*(?:export\\s+)?(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)(?:\\s*:\\s*[^=]+?)?\\s*=\\s*new\\s+${escapeRegExp(className)}\\s*\\((.*)\\)\\s*;?\\s*$`,
        ).exec(lineText);
        if (site) {
          const identifier = site[1] as string;
          const argsSource = (site[2] ?? '').trim();
          emailClients.push({ file: rel, line: index + 1, identifier, className, statement: lineText, argsSource });
          clientIdentifiers.set(identifier, rel);
          for (const envMatch of argsSource.matchAll(/process\.env\.([A-Za-z_][A-Za-z0-9_]*)|process\.env\[['"]([A-Za-z_][A-Za-z0-9_]*)['"]\]/g)) {
            resendArgVars.add((envMatch[1] ?? envMatch[2]) as string);
          }
          supported.push({ id: `email.client.${rel}:${index + 1}`, message: `Resend client "${identifier}" created at module level`, file: rel, line: index + 1 });
        } else {
          pending.push({ id: `email.instantiation.${rel}:${index + 1}`, area: 'email', blocking: false, reason: 'Resend client created in a form CloneToDemo does not rewrite (it expects `const x = new Resend(...)` on one line)', suggestion: 'Move the client to a single module-level statement, or wrap it by hand with createDemoAwareClient().', file: rel, line: index + 1 });
        }
      }
    });
  }

  for (const [identifier, definingFile] of clientIdentifiers) {
    for (const [rel, text] of sources) {
      const importsIdentifier = rel === definingFile || new RegExp(`import\\s*\\{[^}]*\\b${escapeRegExp(identifier)}\\b[^}]*\\}`).test(text);
      if (!importsIdentifier) continue;
      const lines = text.split('\n');
      lines.forEach((lineText, index) => {
        const callRe = new RegExp(`\\b${escapeRegExp(identifier)}\\.([A-Za-z_$][\\w$]*)(?:\\.([A-Za-z_$][\\w$]*))?\\s*\\(`, 'g');
        for (const call of lineText.matchAll(callRe)) {
          const method = call[2] ? `${call[1]}.${call[2]}` : (call[1] as string);
          const ok = method === 'emails.send';
          emailUsages.push({ file: rel, line: index + 1, identifier, method, supported: ok });
          if (!ok) {
            pending.push({ id: `email.method.${method}.${rel}:${index + 1}`, area: 'email', blocking: false, reason: `${identifier}.${method}() is not emulated by the local mailbox (only emails.send is)`, suggestion: 'Keep this call out of the demo flow or extend the adapter in the generated mail-adapter.ts.', file: rel, line: index + 1 });
          }
        }
      });
    }
  }

  if (emailProvider?.supported && emailClients.length === 0) {
    pending.push({ id: 'email.client.missing', area: 'email', blocking: true, reason: 'Resend is declared but no `new Resend(...)` client was found in the sources', suggestion: 'CloneToDemo rewrites the line where the client is created. Make sure it exists in app/, lib/ or src/.' });
  }
  if (!emailProvider) {
    pending.push({ id: 'email.none', area: 'email', blocking: true, reason: 'No email SDK declared in package.json', suggestion: 'CloneToDemo 0.1 builds demos for email invitation flows sent through Resend.', file: 'package.json' });
  } else if (!emailProvider.supported) {
    pending.push({ id: 'email.unsupported-only', area: 'email', blocking: true, reason: `Only ${emailProvider.package} is declared and it has no local adapter yet`, suggestion: 'Resend is the supported provider in 0.1. See docs/SUPPORTED-PATTERNS.md.' });
  }

  // Env example
  let envFile: string | null = null;
  for (const candidate of ENV_EXAMPLE_FILES) {
    if (fileSet.has(candidate)) {
      envFile = candidate;
      break;
    }
  }
  const variables: EnvVariable[] = [];
  let dataStore: InspectReport['dataStore'] = null;
  if (envFile) {
    const entries = parseEnvExample(await readTextFile(path.join(root, envFile)));
    for (const entry of entries) {
      const { classification, demoValue } = classifyEnv(entry.name, entry.value, resendArgVars);
      variables.push({ name: entry.name, classification, demoValue, line: entry.line });
      if (classification === 'data-file' && !dataStore) {
        dataStore = { kind: 'json-file', envVar: entry.name };
        supported.push({ id: `data.${entry.name}`, message: `JSON file store configured by ${entry.name}`, file: envFile, line: entry.line });
      }
      if (classification === 'unknown') {
        const hint = ENV_PREFIX_HINTS.find(([re]) => re.test(entry.name));
        pending.push({
          id: `env.${entry.name}`,
          area: 'env',
          blocking: false,
          reason: hint ? `${entry.name} configures ${hint[1]}, which has no local demo value` : `${entry.name} has no known demo value`,
          suggestion: `Give ${entry.name} a safe local value in demo/run.mjs or make the feature optional in demo mode.`,
          file: envFile,
          line: entry.line,
        });
      }
    }
    supported.push({ id: 'env.example', message: `${envFile} lists ${entries.length} variables`, file: envFile });
  } else {
    pending.push({ id: 'env.example.missing', area: 'env', blocking: false, reason: 'No .env.example, .env.sample or .env.template found', suggestion: 'Without it CloneToDemo cannot tell which settings the demo must provide.' });
  }
  if (!dataStore) {
    pending.push({ id: 'data.none', area: 'data', blocking: false, reason: 'No supported data store found (JSON file path in an env var such as DATA_FILE)', suggestion: 'Demo data will not be reseeded on restart. See docs/SUPPORTED-PATTERNS.md.' });
  }

  // Script name
  const scripts = pkg.scripts ?? {};
  const demoConflict = typeof scripts['demo'] === 'string';
  const demoName = demoConflict ? 'demo:local' : 'demo';
  if (demoConflict) {
    pending.push({ id: 'scripts.demo.exists', area: 'layout', blocking: false, reason: 'package.json already has a "demo" script', suggestion: 'The patch adds "demo:local" instead and leaves the existing script untouched.', file: 'package.json' });
  }

  // Layout conflicts with generated files
  const conflicts = ['demo/run.mjs', 'demo/seed.json', 'demo/offline-guard.cjs', 'demo/README.md'];
  if (router.dir) conflicts.push(`${router.dir}/demo/mailbox/page.tsx`, `${router.dir}/api/demo/mailbox/route.ts`);
  for (const target of conflicts) {
    if (fileSet.has(target)) {
      pending.push({ id: `layout.conflict.${target}`, area: 'layout', blocking: true, reason: `${target} already exists`, suggestion: 'Rename or remove the file before generating the demo patch.', file: target });
    }
  }

  const status: TemplateStatus = pending.some((p) => p.blocking) ? 'unsupported' : pending.length > 0 ? 'partial' : 'supported';

  return {
    schemaVersion: SCHEMA_VERSION,
    tool: TOOL_NAME,
    command: 'inspect',
    template: templatePath,
    status,
    framework,
    language,
    router,
    emailProvider,
    emailClients,
    emailUsages,
    envExample: { file: envFile, variables },
    dataStore,
    scripts: { demoName, conflict: demoConflict },
    credentialFilesSkipped: walk.credentialFiles,
    supported,
    pending,
    scannedFiles: sources.size,
  };
}
