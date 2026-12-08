import { dbSafeDeep, dbSafeText } from './db-text';

describe('text that Postgres can store', () => {
  it('drops NUL bytes and keeps everything else', () => {
    expect(dbSafeText('a boy who lived\u0000 under\u0000 the stairs')).toBe(
      'a boy who lived under the stairs',
    );
    const plain = 'Привет — it’s fine: tabs\tand\nnew lines, emoji 😀';
    expect(dbSafeText(plain)).toBe(plain);
  });

  it('replaces a surrogate without its pair and leaves real pairs alone', () => {
    expect(dbSafeText('half \ud83d emoji')).toBe('half � emoji');
    expect(dbSafeText('tail \ude00')).toBe('tail �');
    expect(dbSafeText('whole 😀')).toBe('whole 😀');
  });

  it('cleans every string of a parsed body, nested values and keys included', () => {
    const body = {
      type: 'READING',
      text: 'I read\u0000 a book',
      words: [{ word: 'cup\u0000board', translation: 'шкаф' }, 'dro\u0000wsy'],
      input: { typed: 120, 'no\u0000te': { deep: ['\u0000x'] } },
      count: 3,
      none: null,
    };
    expect(dbSafeDeep(body)).toEqual({
      type: 'READING',
      text: 'I read a book',
      words: [{ word: 'cupboard', translation: 'шкаф' }, 'drowsy'],
      input: { typed: 120, note: { deep: ['x'] } },
      count: 3,
      none: null,
    });
    expect(JSON.stringify(body)).not.toContain('\\u0000');
  });

  it('touches nothing but plain objects, arrays and strings', () => {
    const date = new Date(0);
    const buffer = Buffer.from([0, 1]);
    class Entity {
      name = 'a\u0000b';
    }
    const entity = new Entity();
    expect(dbSafeDeep(date)).toBe(date);
    expect(dbSafeDeep(buffer)).toBe(buffer);
    expect(dbSafeDeep(entity).name).toBe('a\u0000b');
    expect(dbSafeDeep(7)).toBe(7);
    expect(dbSafeDeep(undefined)).toBeUndefined();
  });

  it('does not turn a "__proto__" key into a prototype', () => {
    const body = JSON.parse('{"__proto__\\u0000":{"polluted":true}}') as Record<string, unknown>;
    const cleaned = dbSafeDeep(body);
    expect(Object.getPrototypeOf(cleaned)).toBe(Object.prototype);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect(Object.keys(cleaned)).toEqual(['__proto__']);
  });
});
