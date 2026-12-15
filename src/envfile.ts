export interface EnvEntry {
  name: string;
  value: string;
  line: number;
}

/** Parses a dotenv-style example file. Only names and example values are kept. */
export function parseEnvExample(source: string): EnvEntry[] {
  const entries: EnvEntry[] = [];
  const lines = source.split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) return;
    const name = match[1] as string;
    let value = (match[2] ?? '').trim();
    const quoted = /^(['"])(.*)\1$/.exec(value);
    if (quoted) value = quoted[2] ?? '';
    else value = value.replace(/\s+#.*$/, '');
    entries.push({ name, value, line: index + 1 });
  });
  return entries;
}
