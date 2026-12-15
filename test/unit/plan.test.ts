import { describe, expect, it } from 'vitest';
import { addImport, planDemo, wrapInstantiation } from '../../src/plan.js';
import { parsePatch } from '../../src/diff.js';
import { nodemailerApp, partialSaas, srcLayout, starter } from '../helpers/paths.js';

describe('wrapInstantiation', () => {
  it('keeps export, type annotation and semicolon', () => {
    const line = 'export const mailer: ResendClient = new ResendClient(process.env.MAILER_KEY);';
    expect(wrapInstantiation({ file: 'a.ts', line: 1, identifier: 'mailer', className: 'ResendClient', statement: line, argsSource: '' })).toBe(
      'export const mailer: ResendClient = createDemoAwareClient(() => new ResendClient(process.env.MAILER_KEY));',
    );
  });
});

describe('addImport', () => {
  it('inserts after the last import and after directives', () => {
    expect(addImport("'use server';\nimport a from 'a';\nimport { b } from 'b';\n\ncode();\n", "import x from './x';")).toBe(
      "'use server';\nimport a from 'a';\nimport { b } from 'b';\nimport x from './x';\n\ncode();\n",
    );
    expect(addImport("'use server';\ncode();\n", "import x from './x';")).toBe("'use server';\nimport x from './x';\ncode();\n");
  });
});

describe('planDemo', () => {
  it('plans the reference starter with the expected files', async () => {
    const plan = await planDemo(starter);
    expect(plan.status).toBe('supported');
    expect(plan.scripts).toEqual({ demo: 'demo', reset: 'demo:reset' });
    expect(plan.files.map((f) => `${f.change[0]} ${f.path}`)).toEqual([
      'm package.json',
      'm lib/email.ts',
      'a lib/clonetodemo/mail-adapter.ts',
      'a lib/clonetodemo/local-mailbox.ts',
      'a app/demo/mailbox/page.tsx',
      'a app/api/demo/mailbox/route.ts',
      'a demo/run.mjs',
      'a demo/offline-guard.cjs',
      'a demo/seed.json',
      'a demo/README.md',
      'm .gitignore',
    ]);
    expect(plan.patch).toContain("+const resend = createDemoAwareClient(() => new Resend(process.env.RESEND_API_KEY));");
    expect(plan.patch).toContain("+import { createDemoAwareClient } from './clonetodemo/mail-adapter';");
    expect(parsePatch(plan.patch)).toHaveLength(11);
  });

  it('is deterministic', async () => {
    expect((await planDemo(starter)).patch).toBe((await planDemo(starter)).patch);
  });

  it('only uses fictitious .test addresses in the seed', async () => {
    const plan = await planDemo(starter);
    const seedBlock = plan.patch.split('diff --git a/demo/seed.json')[1]?.split('diff --git')[0] ?? '';
    const emails = [...seedBlock.matchAll(/"email": "([^"]+)"/g)].map((m) => m[1]);
    expect(emails.length).toBe(3);
    for (const email of emails) expect(email).toMatch(/@example\.test$/);
  });

  it('computes relative imports for a src/ layout and an aliased class', async () => {
    const plan = await planDemo(srcLayout);
    expect(plan.patch).toContain("+import { createDemoAwareClient } from './clonetodemo/mail-adapter';");
    expect(plan.patch).toContain('+export const mailer: ResendClient = createDemoAwareClient(() => new ResendClient(process.env.MAILER_KEY));');
    expect(plan.patch).toContain("+import { isDemoMailEnabled } from '../../../server/clonetodemo/mail-adapter';");
    expect(plan.patch).toContain('TEAM_DB_FILE: path.join(stateDir');
    expect(plan.patch).toContain('env.SITE_URL = `http://127.0.0.1:${port}`;');
    expect(plan.patch).toContain('"RESEND_FROM_ADDRESS": "CloneToDemo <demo@example.test>"');
    expect(plan.patch).toContain('for (const name of ["RESEND_API_KEY","MAILER_KEY"])');
    expect(plan.files.find((f) => f.path === '.gitignore')?.change).toBe('added');
  });

  it('plans a partial template and lists the pending adaptations in the preamble', async () => {
    const plan = await planDemo(partialSaas);
    expect(plan.status).toBe('partial');
    expect(plan.scripts).toEqual({ demo: 'demo:local', reset: 'demo:local:reset' });
    expect(plan.patch).toContain('# Pending adaptations');
    expect(plan.patch).toContain('Stripe payments (stripe) needs a local substitute');
    expect(plan.files.some((f) => f.path === 'demo/seed.json')).toBe(false);
    expect(plan.patch).toContain('env.AUTH_SECRET = randomBytes(32)');
  });

  it('refuses an unsupported template', async () => {
    await expect(planDemo(nodemailerApp)).rejects.toMatchObject({ code: 'TEMPLATE_UNSUPPORTED', exitCode: 3 });
  });
});
