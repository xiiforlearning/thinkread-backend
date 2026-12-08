import { globalConfig } from '../../config/global.config';
import type { NarrativeTense } from './report-errors.prompt';

/**
 * How a text is written, counted by code (ТЗ v3 §3.4, group B): nothing here is an opinion.
 * Stored with the report's metrics; the profile is the average of the last reports.
 */
export interface StyleFeatures {
  /** Average words per sentence. */
  sentenceLen: number;
  /** Colloquial marks per 100 words: contractions, sentences that start with And/But/So/Then. */
  colloquial: number;
  /** "Bookish" linkers and words of the spec's list per 100 words. */
  bookish: number;
  /** The ones found, as written (for the highlight in the card). */
  bookishWords: string[];
  /** Em dashes, semicolons — punctuation a learner rarely types. */
  punct: number;
  /** "This shows that…", "In conclusion…" — the intro-details-moral shape; the phrases found. */
  moral: string[];
  /** The tense the events are told in. */
  tense: NarrativeTense;
}

export interface Sentence {
  text: string;
  /** Offset of the sentence in the prose it was cut from. */
  start: number;
}

/** Sentences of a prose with their offsets (the card highlights inside one or two of them). */
export function sentencesOf(prose: string): Sentence[] {
  const out: Sentence[] = [];
  const re = /[^.!?…\n]+(?:[.!?…]+["”’)]*|\n|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(prose)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex += 1;
      continue;
    }
    const lead = m[0].length - m[0].trimStart().length;
    const text = m[0].trim();
    if (text.split(/\s+/).filter(Boolean).length >= 2) out.push({ text, start: m.index + lead });
  }
  return out;
}

const WORD = /[A-Za-z][A-Za-z'’-]*/g;
const CONTRACTION = /\b[A-Za-z]+['’](?:s|t|re|ve|ll|d|m)\b/gi;
const SIMPLE_START = /^(?:and|but|so|then|also|because)\b/i;

const PAST_WORDS = new Set(
  (
    'was were had did went said saw took got came made told found gave knew thought felt left ' +
    'became began wanted decided asked started tried looked called lived helped talked ' +
    'happened met ran sat stood heard kept lost brought bought caught fell understood wrote ' +
    'read spoke woke opened closed turned walked showed needed loved liked died killed'
  ).split(' '),
);
const PRESENT_WORDS = new Set(
  (
    'is are has does goes says sees takes gets comes makes tells finds gives knows thinks ' +
    'feels leaves becomes begins wants decides asks starts tries looks calls lives helps ' +
    'talks happens meets runs sits stands hears keeps loses brings buys catches falls ' +
    'understands writes reads speaks wakes opens closes turns walks shows needs loves likes dies'
  ).split(' '),
);

/** The tense the events are told in, by the verb forms — the fallback when the model gave none. */
export function tenseOf(prose: string): NarrativeTense {
  let past = 0;
  let present = 0;
  for (const raw of prose.match(WORD) ?? []) {
    // "didn't" → did, "doesn't" → does, "it's" → it: the verb decides, not the contraction.
    const w = raw
      .toLowerCase()
      .replace(/n['’]t$/, '')
      .replace(/['’].*$/, '');
    if (PAST_WORDS.has(w) || w === 'could' || (w.length > 4 && w.endsWith('ed'))) past += 1;
    else if (PRESENT_WORDS.has(w) || w === 'do' || w === 'ca') present += 1;
  }
  const total = past + present;
  if (total < 3) return 'MIXED';
  if (past / total >= 0.7) return 'PAST';
  if (present / total >= 0.7) return 'PRESENT';
  return 'MIXED';
}

function per100(count: number, words: number): number {
  return words > 0 ? Math.round((count / words) * 1000) / 10 : 0;
}

/** Every occurrence of the configured phrases in the text, as written, with offsets. */
export function findPhrases(
  text: string,
  phrases: readonly string[],
): Array<{ start: number; end: number; text: string }> {
  const out: Array<{ start: number; end: number; text: string }> = [];
  for (const phrase of phrases) {
    const pattern = phrase
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\s+/g, '\\s+')
      // "not only … but also": the dots stand for the words in between.
      .replace(/\\s\+…\\s\+|…/g, '\\b[^.!?\\n]{1,80}?\\b');
    const re = new RegExp(`(?<![A-Za-z])${pattern}(?![A-Za-z])`, 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      out.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
      if (m[0].length === 0) re.lastIndex += 1;
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** The style features of a prose. `tense` is the model's label when there is one. */
export function styleOf(prose: string, tense?: NarrativeTense | null): StyleFeatures {
  const cfg = globalConfig.ai.possibleAi.style;
  const words = (prose.match(WORD) ?? []).length;
  const sentences = sentencesOf(prose);
  const contractions = (prose.match(CONTRACTION) ?? []).length;
  const simpleStarts = sentences.filter((s) => SIMPLE_START.test(s.text)).length;
  const bookish = findPhrases(prose, cfg.bookish);
  const moral = findPhrases(prose, cfg.moral);
  const uniq = (xs: string[]): string[] => [...new Set(xs.map((x) => x.toLowerCase()))];
  return {
    sentenceLen: sentences.length > 0 ? Math.round((words / sentences.length) * 10) / 10 : 0,
    colloquial: per100(contractions + simpleStarts, words),
    bookish: per100(bookish.length, words),
    bookishWords: uniq(bookish.map((b) => b.text)),
    punct: (prose.match(/[—;]|\s–\s/g) ?? []).length,
    moral: uniq(moral.map((m) => m.text)),
    tense: tense ?? tenseOf(prose),
  };
}
