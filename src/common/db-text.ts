/**
 * Text that is valid JSON but that Postgres refuses: a NUL byte (`\u0000`) in a `text` or
 * `jsonb` value, a lone surrogate (`\ud83d` without its pair) in `jsonb`. The INSERT fails and
 * the request answers 500, so such characters are taken out at the door instead.
 */
const NUL = '\u0000';
const ANY_SURROGATE = /[\uD800-\uDFFF]/;
/** In unicode mode a surrogate matches only when it has no pair. */
const LONE_SURROGATE = /\p{Cs}/gu;

/** The text without NUL bytes, a lone surrogate replaced with U+FFFD. */
export function dbSafeText(text: string): string {
  const noNul = text.includes(NUL) ? text.split(NUL).join('') : text;
  return ANY_SURROGATE.test(noNul) ? noNul.replace(LONE_SURROGATE, '\uFFFD') : noNul;
}

function isPlain(value: object): value is Record<string, unknown> {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * `dbSafeText` for every string of a parsed JSON value — nested objects and arrays, keys
 * included. Plain objects and arrays are changed in place; anything else (a class instance,
 * a Buffer, a Date) is left alone.
 */
export function dbSafeDeep<T>(value: T): T {
  if (typeof value === 'string') return dbSafeText(value) as T;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = dbSafeDeep<unknown>(value[i]);
    return value;
  }
  if (value !== null && typeof value === 'object' && isPlain(value)) cleanObject(value);
  return value;
}

function cleanObject(obj: Record<string, unknown>): void {
  for (const key of Object.keys(obj)) {
    const cleaned = dbSafeDeep(obj[key]);
    const safeKey = dbSafeText(key);
    if (safeKey === key) {
      if (cleaned !== obj[key]) obj[key] = cleaned;
      continue;
    }
    delete obj[key];
    // defineProperty, not assignment: the key may be "__proto__".
    Object.defineProperty(obj, safeKey, {
      value: cleaned,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
}
