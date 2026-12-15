import { describe, expect, it } from 'vitest';
import { parseEnvExample } from '../../src/envfile.js';

describe('parseEnvExample', () => {
  it('reads names, unquoted values and line numbers and skips comments', () => {
    const entries = parseEnvExample('# comment\nA=1\n\nexport B="two words"\nC=x # trailing\nnot a var\n');
    expect(entries).toEqual([
      { name: 'A', value: '1', line: 2 },
      { name: 'B', value: 'two words', line: 4 },
      { name: 'C', value: 'x', line: 5 },
    ]);
  });

  it('accepts empty values and CRLF line endings', () => {
    expect(parseEnvExample('KEY=\r\nOTHER=v\r\n')).toEqual([
      { name: 'KEY', value: '', line: 1 },
      { name: 'OTHER', value: 'v', line: 2 },
    ]);
  });
});
