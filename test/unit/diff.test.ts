import { describe, expect, it } from 'vitest';
import { applyFilePatch, assertSafeRelativePath, parsePatch, renderFileDiff } from '../../src/diff.js';

function roundTrip(oldText: string | null, newText: string): string {
  const patch = renderFileDiff({ path: 'f.txt', oldText, newText });
  const [file] = parsePatch(patch);
  if (!file) throw new Error('no file in patch');
  return applyFilePatch(oldText, file);
}

const cases: Array<[string, string | null, string]> = [
  ['new file', null, 'a\nb\n'],
  ['insert in the middle', 'a\nb\nc\nd\ne\nf\ng\nh\n', 'a\nb\nc\nX\nd\ne\nf\ng\nh\n'],
  ['change first and last line', '1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n', 'one\n2\n3\n4\n5\n6\n7\n8\n9\nten\n'],
  ['two separate hunks', Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n') + '\n', Array.from({ length: 30 }, (_, i) => (i === 3 || i === 25 ? `changed${i}` : `l${i}`)).join('\n') + '\n'],
  ['old file without final newline', 'a\nb', 'a\nb\nc\n'],
  ['new file without final newline', 'a\nb\n', 'a\nB'],
  ['lines that look like headers', 'x\n', 'x\n-- not a header\n++ neither\n--- also content\n'],
  ['delete everything', 'a\nb\n', ''],
];

describe('renderFileDiff + applyFilePatch', () => {
  for (const [name, oldText, newText] of cases) {
    it(`round-trips: ${name}`, () => {
      expect(roundTrip(oldText, newText)).toBe(newText);
    });
  }

  it('renders a git-style header for new files', () => {
    const patch = renderFileDiff({ path: 'demo/seed.json', oldText: null, newText: '{}\n' });
    expect(patch).toBe('diff --git a/demo/seed.json b/demo/seed.json\nnew file mode 100644\n--- /dev/null\n+++ b/demo/seed.json\n@@ -0,0 +1 @@\n+{}\n');
  });

  it('returns an empty string when nothing changed', () => {
    expect(renderFileDiff({ path: 'a', oldText: 'x\n', newText: 'x\n' })).toBe('');
  });

  it('refuses to apply when the context no longer matches', () => {
    const patch = renderFileDiff({ path: 'f', oldText: 'a\nb\nc\n', newText: 'a\nB\nc\n' });
    const [file] = parsePatch(patch);
    expect(() => applyFilePatch('a\nchanged\nc\n', file!)).toThrow(/does not apply/);
  });

  it('ignores a preamble before the first file and rejects truncated hunks', () => {
    const patch = '# CloneToDemo plan\n# notes\n' + renderFileDiff({ path: 'f', oldText: null, newText: 'a\nb\n' });
    expect(parsePatch(patch)).toHaveLength(1);
    expect(() => parsePatch('diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n a\n')).toThrow(/middle of a hunk/);
  });
});

describe('assertSafeRelativePath', () => {
  it('rejects traversal, absolute paths and credential files', () => {
    for (const bad of ['../x', '/etc/passwd', 'a/../../b', '.env', 'conf/.env.local', 'node_modules/x/index.js', 'a\\b', './a']) {
      expect(() => assertSafeRelativePath(bad), bad).toThrow();
    }
    expect(() => assertSafeRelativePath('app/demo/mailbox/page.tsx')).not.toThrow();
  });
});
