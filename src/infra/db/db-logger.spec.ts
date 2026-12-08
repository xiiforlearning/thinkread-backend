import { DbLogger, describeParam } from './db-logger';

describe('database log', () => {
  const text = 'I read Harry Potter. It was about a boy who lived under the stairs';
  let out: string[];
  let spies: jest.SpyInstance[];

  beforeEach(() => {
    out = [];
    const collect = (...args: unknown[]): void => void out.push(args.map(String).join(' '));
    spies = (['log', 'info', 'warn', 'error'] as const).map((method) =>
      jest.spyOn(console, method).mockImplementation(collect),
    );
  });
  afterEach(() => spies.forEach((spy) => spy.mockRestore()));

  it('describes a parameter without its value', () => {
    expect(describeParam(text)).toBe(`string(${text.length})`);
    expect(describeParam(null)).toBe('null');
    expect(describeParam(42)).toBe('number');
    expect(describeParam(true)).toBe('boolean');
    expect(describeParam(new Date(0))).toBe('date');
    expect(describeParam(Buffer.from('abc'))).toBe('bytes(3)');
    expect(describeParam(['a', 'b'])).toBe('array(2)');
    expect(describeParam({ text })).toBe('object');
  });

  it('prints a failed query with the statement and the error, never the values', () => {
    const draft = JSON.stringify({ reportDraft: { text } });
    new DbLogger(['error', 'warn']).logQueryError(
      new Error('unsupported Unicode escape sequence'),
      'UPDATE "students" SET "dialog_state" = $1 WHERE "id" IN ($2)',
      [draft, '11111111-1111-4111-8111-111111111111'],
    );
    const printed = out.join('\n');
    expect(printed).toContain('UPDATE');
    expect(printed).toContain('unsupported Unicode escape sequence');
    expect(printed).toContain(`string(${draft.length})`);
    expect(printed).not.toContain('Harry Potter');
    expect(printed).not.toContain('11111111-1111-4111-8111-111111111111');
  });

  it('keeps the values out of slow and plain query lines as well', () => {
    const logger = new DbLogger('all');
    logger.logQuerySlow(1500, 'INSERT INTO "reports"("raw_text") VALUES ($1)', [text]);
    logger.logQuery('INSERT INTO "reports"("raw_text") VALUES ($1)', [text]);
    const printed = out.join('\n');
    expect(printed).toContain('INSERT');
    expect(printed).not.toContain('Harry Potter');
  });

  it('stays quiet about failed queries when the error level is off', () => {
    new DbLogger(['warn']).logQueryError(new Error('boom'), 'SELECT 1', [text]);
    expect(out).toEqual([]);
  });
});
