import { globalConfig } from '../../config/global.config';

/**
 * How a report was typed in the Mini App (01.12.2026: the "soft" tracker). Counters only —
 * never the keys or the text. Sent by the client with the text, so it is a hint for the
 * teacher, not evidence: a line in the card and in the report window, never a flag by itself.
 */
export interface InputStats {
  /** Active typing time, ms: gaps longer than half a minute are not counted. */
  typingMs: number;
  /** Characters the student typed key by key. */
  typedChars: number;
  /** Characters that arrived by paste or drop. */
  pastedChars: number;
  pastes: number;
  /**
   * Characters that arrived in one-shot insertions of `input.chunkChars` or more that were not
   * paste events: the keyboard's clipboard chip, dictation, a restored draft is not one.
   */
  chunkChars: number;
  /** The largest single insertion, characters. */
  maxChunk: number;
  /** Deleting actions (backspace, cut, replacing a selection). */
  deletions: number;
  /** Times the student came back to the field (a restored draft starts a new one). */
  sessions: number;
  /** Pastes and chunks refused while `input.blockPaste` was on. */
  blocked: number;
}

const KEYS: readonly (keyof InputStats)[] = [
  'typingMs',
  'typedChars',
  'pastedChars',
  'pastes',
  'chunkChars',
  'maxChunk',
  'deletions',
  'sessions',
  'blocked',
];

/** Whatever the client sent → non-negative integers within sane bounds; null when unusable. */
export function cleanInput(raw: unknown): InputStats | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const out = {} as InputStats;
  for (const key of KEYS) {
    const n = Number(src[key]);
    out[key] = Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), 100_000_000) : 0;
  }
  return out;
}

/** The clarification answer is typed too: its counters join those of the first text. */
export function mergeInput(a: InputStats | null, b: InputStats | null): InputStats | null {
  if (!a) return b;
  if (!b) return a;
  const out = {} as InputStats;
  for (const key of KEYS)
    out[key] = key === 'maxChunk' ? Math.max(a[key], b[key]) : a[key] + b[key];
  return out;
}

export interface InputView extends InputStats {
  /** Share of the text that was not typed key by key (pasted or inserted in chunks), 0..1. */
  insertedShare: number;
  /** Typed characters per minute of active typing; null when nothing was typed. */
  charsPerMinute: number | null;
  /** The speed is above what a person types on a phone (`input.maxCharsPerMinute`). */
  tooFast: boolean;
}

/** The counters plus what the teacher reads from them. */
export function inputView(stats: InputStats | null): InputView | null {
  if (!stats) return null;
  const inserted = stats.pastedChars + stats.chunkChars;
  const total = inserted + stats.typedChars;
  const minutes = stats.typingMs / 60_000;
  const cpm = stats.typedChars > 0 && minutes > 0 ? Math.round(stats.typedChars / minutes) : null;
  return {
    ...stats,
    insertedShare: total > 0 ? Math.round((inserted / total) * 100) / 100 : 0,
    charsPerMinute: cpm,
    tooFast: cpm !== null && stats.typedChars >= 200 && cpm > globalConfig.input.maxCharsPerMinute,
  };
}
