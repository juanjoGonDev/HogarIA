import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

/** The client looks prices up by this key: if both copies drift, stored prices become invisible. */
describe('product key client copy', () => {
  const server = read('./product-key.ts');
  const client = read('../../../frontend/src/app/shared/models/shopping.model.ts');
  const slice = (source: string, start: string, end: string) => {
    const from = source.indexOf(start);
    expect(from).toBeGreaterThanOrEqual(0);
    return source.slice(from, source.indexOf(end, from) + end.length).replace(/\s+/g, '');
  };

  it.each([
    ['unit abbreviations', 'const UNIT_ABBREVIATIONS', '\n];'],
    ['noise', 'const NOISE', ';\n']
  ])('has the same %s', (_name, start, end) => {
    expect(slice(client, start, end)).toBe(slice(server, start, end));
  });

  it('has the same normalisation body', () => {
    const body = (source: string, name: string) =>
      slice(source, `export function ${name}(input`, '\n}').replace(name, '');
    expect(body(client, 'productKeyOf')).toBe(body(server, 'normalizeProductName'));
  });
});
