import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CloneToDemoError, ExitCode } from './errors.js';
import { isCredentialFile } from './fsutil.js';

/** One file change, expressed as the full old and new text. `oldText` is null for a new file. */
export interface FileChange {
  path: string;
  oldText: string | null;
  newText: string;
}

type Op = { kind: ' ' | '-' | '+'; text: string };

interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  ops: Op[];
}

const MAX_LINES = 4000;
const NO_NEWLINE = '\\ No newline at end of file';

function splitLines(text: string): { lines: string[]; finalNewline: boolean } {
  if (text === '') return { lines: [], finalNewline: true };
  const finalNewline = text.endsWith('\n');
  const body = finalNewline ? text.slice(0, -1) : text;
  return { lines: body.split('\n'), finalNewline };
}

/** Longest-common-subsequence line diff. Inputs are small source files, so O(n·m) is fine. */
function diffLines(a: string[], b: string[]): Op[] {
  if (a.length > MAX_LINES || b.length > MAX_LINES) {
    throw new CloneToDemoError('FILE_TOO_LARGE', `File too large to diff (${Math.max(a.length, b.length)} lines)`, ExitCode.UNSUPPORTED);
  }
  const n = a.length;
  const m = b.length;
  const width = m + 1;
  const table = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[i] === b[j] ? (table[(i + 1) * width + j + 1] as number) + 1 : Math.max(table[(i + 1) * width + j] as number, table[i * width + j + 1] as number);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ kind: ' ', text: a[i] as string });
      i += 1;
      j += 1;
    } else if ((table[(i + 1) * width + j] as number) >= (table[i * width + j + 1] as number)) {
      ops.push({ kind: '-', text: a[i] as string });
      i += 1;
    } else {
      ops.push({ kind: '+', text: b[j] as string });
      j += 1;
    }
  }
  while (i < n) ops.push({ kind: '-', text: a[i++] as string });
  while (j < m) ops.push({ kind: '+', text: b[j++] as string });
  return ops;
}

function buildHunks(ops: Op[], context: number): Hunk[] {
  const hunks: Hunk[] = [];
  const changeIdx = ops.map((op, idx) => (op.kind === ' ' ? -1 : idx)).filter((idx) => idx >= 0);
  if (changeIdx.length === 0) return hunks;

  // Group changes whose context windows overlap.
  const groups: Array<[number, number]> = [];
  let start = changeIdx[0] as number;
  let end = start;
  for (const idx of changeIdx.slice(1)) {
    if (idx - end <= context * 2) end = idx;
    else {
      groups.push([start, end]);
      start = idx;
      end = idx;
    }
  }
  groups.push([start, end]);

  // Line numbers before each op.
  const oldAt: number[] = [];
  const newAt: number[] = [];
  let o = 1;
  let nn = 1;
  for (const op of ops) {
    oldAt.push(o);
    newAt.push(nn);
    if (op.kind !== '+') o += 1;
    if (op.kind !== '-') nn += 1;
  }

  for (const [gStart, gEnd] of groups) {
    const from = Math.max(0, gStart - context);
    const to = Math.min(ops.length - 1, gEnd + context);
    const slice = ops.slice(from, to + 1);
    const oldLines = slice.filter((op) => op.kind !== '+').length;
    const newLines = slice.filter((op) => op.kind !== '-').length;
    hunks.push({
      oldStart: oldLines === 0 ? (oldAt[from] as number) - 1 : (oldAt[from] as number),
      oldLines,
      newStart: newLines === 0 ? (newAt[from] as number) - 1 : (newAt[from] as number),
      newLines,
      ops: slice,
    });
  }
  return hunks;
}

function range(start: number, count: number): string {
  return count === 1 ? `${start}` : `${start},${count}`;
}

/** Renders a git-compatible unified diff for one file. Returns '' when nothing changed. */
export function renderFileDiff(change: FileChange, context = 3): string {
  const { path: file, oldText, newText } = change;
  if (oldText === newText) return '';
  const oldSplit = splitLines(oldText ?? '');
  const newSplit = splitLines(newText);
  const ops = diffLines(oldSplit.lines, newSplit.lines);
  const hunks = buildHunks(ops, context);
  const out: string[] = [`diff --git a/${file} b/${file}`];
  if (oldText === null) out.push('new file mode 100644', '--- /dev/null');
  else out.push(`--- a/${file}`);
  out.push(`+++ b/${file}`);

  const lastOld = oldSplit.lines.length - 1;
  const lastNew = newSplit.lines.length - 1;
  for (const hunk of hunks) {
    out.push(`@@ -${range(hunk.oldStart, hunk.oldLines)} +${range(hunk.newStart, hunk.newLines)} @@`);
    let oldLine = hunk.oldStart - (hunk.oldLines === 0 ? 0 : 1);
    let newLine = hunk.newStart - (hunk.newLines === 0 ? 0 : 1);
    for (const op of hunk.ops) {
      out.push(`${op.kind}${op.text}`);
      const isLastOld = op.kind !== '+' && oldLine === lastOld;
      const isLastNew = op.kind !== '-' && newLine === lastNew;
      if (op.kind !== '+') oldLine += 1;
      if (op.kind !== '-') newLine += 1;
      if ((op.kind === '-' && isLastOld && !oldSplit.finalNewline) || (op.kind === '+' && isLastNew && !newSplit.finalNewline) || (op.kind === ' ' && ((isLastOld && !oldSplit.finalNewline) || (isLastNew && !newSplit.finalNewline)))) {
        out.push(NO_NEWLINE);
      }
    }
  }
  return out.join('\n') + '\n';
}

export interface ParsedFilePatch {
  path: string;
  isNew: boolean;
  hunks: Array<{ oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }>;
}

/** Parses the subset of unified diff that CloneToDemo writes. Text before the first `diff --git` is ignored. */
export function parsePatch(patch: string): ParsedFilePatch[] {
  const lines = patch.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const files: ParsedFilePatch[] = [];
  let current: ParsedFilePatch | null = null;
  let hunk: ParsedFilePatch['hunks'][number] | null = null;
  let remainingOld = 0;
  let remainingNew = 0;
  for (const line of lines) {
    // Inside a hunk every line is content until both counters reach zero.
    if (hunk && (remainingOld > 0 || remainingNew > 0)) {
      const kind = line[0];
      if (line === '' || kind === ' ') {
        hunk.lines.push(line === '' ? ' ' : line);
        remainingOld -= 1;
        remainingNew -= 1;
      } else if (kind === '-') {
        hunk.lines.push(line);
        remainingOld -= 1;
      } else if (kind === '+') {
        hunk.lines.push(line);
        remainingNew -= 1;
      } else if (line === NO_NEWLINE) {
        hunk.lines.push(line);
      } else {
        throw invalid(`unexpected line in ${current?.path ?? 'patch'}: ${line}`);
      }
      if (remainingOld < 0 || remainingNew < 0) throw invalid(`hunk longer than its header in ${current?.path ?? 'patch'}`);
      continue;
    }
    if (line === NO_NEWLINE && hunk) {
      hunk.lines.push(line);
      continue;
    }
    if (line.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
      if (!m || m[1] !== m[2]) throw invalid(`unsupported diff header: ${line}`);
      current = { path: m[2] as string, isNew: false, hunks: [] };
      files.push(current);
      hunk = null;
      continue;
    }
    if (!current) continue; // preamble before the first file
    if (line.startsWith('new file mode')) {
      current.isNew = true;
      continue;
    }
    if (line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('index ')) continue;
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (header) {
      hunk = {
        oldStart: Number(header[1]),
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]),
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        lines: [],
      };
      remainingOld = hunk.oldLines;
      remainingNew = hunk.newLines;
      current.hunks.push(hunk);
      continue;
    }
    throw invalid(`unexpected line in ${current.path}: ${line}`);
  }
  if (remainingOld > 0 || remainingNew > 0) throw invalid('patch ends in the middle of a hunk');
  return files;
}

function invalid(message: string): CloneToDemoError {
  return new CloneToDemoError('INVALID_PATCH', `Invalid patch: ${message}`, ExitCode.USAGE);
}

/** Rejects absolute paths, parent traversal and credential files. */
export function assertSafeRelativePath(file: string): void {
  const normalized = path.posix.normalize(file);
  if (path.posix.isAbsolute(file) || normalized.startsWith('../') || normalized === '..' || file.includes('\\') || normalized !== file) {
    throw invalid(`unsafe path ${file}`);
  }
  if (normalized.split('/').some((part) => part === 'node_modules' || part === '.git')) throw invalid(`refusing to write inside ${file}`);
  if (isCredentialFile(path.posix.basename(normalized))) throw invalid(`refusing to write credential file ${file}`);
}

/** Applies one parsed file patch to its old text. Context must match exactly: there is no fuzz. */
export function applyFilePatch(oldText: string | null, filePatch: ParsedFilePatch): string {
  const { lines: oldLines, finalNewline } = splitLines(oldText ?? '');
  const result: string[] = [];
  let cursor = 0; // index into oldLines
  let resultFinalNewline = finalNewline;
  for (const hunk of filePatch.hunks) {
    const start = hunk.oldLines === 0 ? hunk.oldStart : hunk.oldStart - 1;
    if (start < cursor || start > oldLines.length) throw conflict(filePatch.path, hunk.oldStart);
    while (cursor < start) result.push(oldLines[cursor++] as string);
    let lastKind: string | null = null;
    for (const raw of hunk.lines) {
      if (raw === NO_NEWLINE) {
        if (lastKind === '+' || lastKind === ' ') resultFinalNewline = false;
        continue;
      }
      const kind = raw[0];
      const text = raw.slice(1);
      lastKind = kind ?? null;
      if (kind === ' ' || kind === '-') {
        if (oldLines[cursor] !== text) throw conflict(filePatch.path, cursor + 1);
        cursor += 1;
        if (kind === ' ') result.push(text);
      } else if (kind === '+') {
        result.push(text);
        resultFinalNewline = true;
      }
    }
  }
  while (cursor < oldLines.length) result.push(oldLines[cursor++] as string);
  if (result.length === 0) return '';
  return result.join('\n') + (resultFinalNewline ? '\n' : '');
}

function conflict(file: string, line: number): CloneToDemoError {
  return new CloneToDemoError('PATCH_CONFLICT', `Patch does not apply to ${file} near line ${line}`, ExitCode.CHECK_FAILED, 'The template changed after the patch was planned. Run `clonetodemo plan` again.');
}

/**
 * Applies a patch inside `root`. Every file is validated before anything is written,
 * so a conflicting patch leaves the directory untouched.
 */
export async function applyPatchToDirectory(root: string, patch: string): Promise<Array<{ path: string; change: 'added' | 'modified' }>> {
  const parsed = parsePatch(patch);
  if (parsed.length === 0) throw invalid('no file changes found');
  const writes: Array<{ path: string; text: string; change: 'added' | 'modified' }> = [];
  for (const filePatch of parsed) {
    assertSafeRelativePath(filePatch.path);
    const absolute = path.join(root, filePatch.path);
    let oldText: string | null = null;
    try {
      oldText = await readFile(absolute, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (filePatch.isNew && oldText !== null) {
      throw new CloneToDemoError('PATCH_CONFLICT', `${filePatch.path} already exists`, ExitCode.CHECK_FAILED);
    }
    if (!filePatch.isNew && oldText === null) {
      throw new CloneToDemoError('PATCH_CONFLICT', `${filePatch.path} does not exist`, ExitCode.CHECK_FAILED);
    }
    writes.push({ path: filePatch.path, text: applyFilePatch(oldText, filePatch), change: filePatch.isNew ? 'added' : 'modified' });
  }
  for (const write of writes) {
    const absolute = path.join(root, write.path);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, write.text, 'utf8');
  }
  return writes.map(({ path: p, change }) => ({ path: p, change }));
}
