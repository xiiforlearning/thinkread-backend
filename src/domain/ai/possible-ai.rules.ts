import { globalConfig } from '../../config/global.config';
import { FragmentMark, ReportMetrics } from '../flags/flag.enums';
import { findPhrases, sentencesOf } from './style-markers';

/**
 * The rules of the Possible AI flag (ТЗ v3 §3) as pure functions: the profile of a student
 * from the last measured reports, the three groups of signs, the strength of a card. No model
 * here and no database — numbers in, a decision out; every threshold comes from
 * `globalConfig.ai.possibleAi`.
 */

/** Metrics measured the v3 way with enough prose — the only ones a profile is built from. */
export type Measured = ReportMetrics & Required<Pick<ReportMetrics, 'v' | 'errorCats' | 'style'>>;

export function isMeasured(m: ReportMetrics | null | undefined): m is Measured {
  return (
    !!m && m.v === 3 && !!m.style && !!m.errorCats && m.words >= globalConfig.ai.possibleAi.minWords
  );
}

export interface Profile {
  /** The student's own reports, or the norm of the level when there are too few of them. */
  basis: 'profile' | 'level';
  reports: number;
  errorsPer100: number;
  /** The error categories the student makes most (up to three, each at least twice). */
  typical: string[];
  mechanicsPer100: number;
  sentenceLen: number;
  colloquial: number;
  bookish: number;
  /** Em dashes and semicolons over the whole profile. */
  punct: number;
  /** Closing "moral" phrases over the whole profile. */
  moral: number;
  /** Share of the profile's reports told in the present tense; null = unknown (level norm). */
  presentShare: number | null;
  /**
   * The class sample the profile leans on (§3.7), when there is a fresh one: what the student
   * writes like in front of the teacher. Null = no sample, the reports alone.
   */
  sample: { errorsPer100: number } | null;
}

function avg(xs: number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}
function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

/**
 * How the student usually writes: the last `history` measured reports (§3.1). With fewer than
 * `minHistory` of them the comparison goes against the level's norm, and the flag then needs
 * all three groups.
 */
/** What students of this level usually write like — the yardstick while there is no profile. */
export function levelNorm(level: string | null): {
  errorsPer100: number;
  sentenceLen: number;
  colloquial: number;
} {
  const norms = globalConfig.ai.possibleAi.levelNorms;
  return norms[level ?? ''] ?? norms.INTERMEDIATE;
}

/**
 * The student's usual from the last measured reports and, when there is one, the class sample.
 * The sample is the only text that is certainly his own (§3.7): it weighs as several reports
 * in the style and its errors become typical ones; the error rate stays the reports' own
 * (the class rate is compared only in `judge`, as the strong signal). With a sample there is
 * a profile from the first report on.
 */
export function buildProfile(
  history: readonly Measured[],
  level: string | null,
  sample: Measured | null = null,
): Profile {
  const cfg = globalConfig.ai.possibleAi;
  const last = history.slice(0, cfg.history);
  if (!sample && last.length < cfg.minHistory) {
    const norm = levelNorm(level);
    return {
      basis: 'level',
      reports: last.length,
      errorsPer100: norm.errorsPer100,
      typical: [],
      mechanicsPer100: 0,
      sentenceLen: norm.sentenceLen,
      colloquial: norm.colloquial,
      bookish: 0,
      punct: 0,
      moral: 0,
      presentShare: null,
      sample: null,
    };
  }
  const weight = sample ? cfg.sample.weight : 0;
  // The sample counts as `weight` reports wherever the profile is an average.
  const mean = (pick: (m: Measured) => number): number =>
    round1(
      (last.reduce((sum, m) => sum + pick(m), 0) + (sample ? pick(sample) * weight : 0)) /
        (last.length + weight),
    );
  const cats = new Map<string, number>();
  const count = (m: Measured, times: number): void => {
    for (const [cat, n] of Object.entries(m.errorCats)) {
      if (cat !== 'MECHANICS') cats.set(cat, (cats.get(cat) ?? 0) + n * times);
    }
  };
  for (const m of last) count(m, 1);
  if (sample) count(sample, weight);
  const everything = sample ? [...last, sample] : last;
  const typical = [...cats.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([cat]) => cat);
  return {
    basis: 'profile',
    reports: last.length,
    // The reports alone: the class rate is not mixed in (shorter text, stress — §3.7), or a
    // report like all his others would read as a drop. Zero when there are no reports yet.
    errorsPer100: round1(avg(last.map((m) => m.errorsPer100))),
    typical,
    mechanicsPer100: mean((m) => m.mechanicsPer100 ?? 0),
    sentenceLen: mean((m) => m.style.sentenceLen),
    colloquial: mean((m) => m.style.colloquial),
    bookish: mean((m) => m.style.bookish),
    punct: everything.reduce((n, m) => n + m.style.punct, 0),
    moral: everything.reduce((n, m) => n + m.style.moral.length, 0),
    presentShare: everything.filter((m) => m.style.tense === 'PRESENT').length / everything.length,
    sample: sample ? { errorsPer100: sample.errorsPer100 } : null,
  };
}

/** Why a student should write a class sample first (§3.7); the order is the priority. */
export type SampleNeed = 'CONFIRMED' | 'ALWAYS_CLEAN' | 'FEW_REPORTS' | 'EXPIRED';

/**
 * Whom a class sample helps most: a student with a confirmed card (his reports cannot be the
 * yardstick), one whose reports have always been clean (own writing or never his own), a
 * newcomer without a profile, and one whose sample is too old to set the norm. Null = a fresh
 * sample is there, or the reports are an honest profile already.
 */
export function sampleNeed(input: {
  /** A measured sample exists and is not older than `sample.maxAgeDays`. */
  fresh: boolean;
  /** A measured sample exists but is too old. */
  expired: boolean;
  /** v3 metrics of the newest reports, newest first. */
  history: readonly Measured[];
  confirmedCard: boolean;
  cleanProfileCard: boolean;
  /** The teacher dismissed a clean card and confirmed none: clean is his own writing. */
  cleared: boolean;
}): SampleNeed | null {
  const cfg = globalConfig.ai.possibleAi;
  if (input.fresh) return null;
  if (input.confirmedCard) return 'CONFIRMED';
  const last = input.history.slice(0, cfg.history);
  const usual = avg(last.map((m) => m.errorsPer100));
  if (
    input.cleanProfileCard ||
    (!input.cleared && last.length >= cfg.minHistory && usual < cfg.clean.minUsual)
  )
    return 'ALWAYS_CLEAN';
  if (input.expired) return 'EXPIRED';
  if (last.length < cfg.minHistory) return 'FEW_REPORTS';
  return null;
}

export type StyleMarkerId =
  | 'TENSE'
  | 'BOOKISH'
  | 'NO_COLLOQUIAL'
  | 'PUNCT'
  | 'STRUCTURE'
  | 'LONG_SENTENCES';

export interface StyleMarker {
  id: StyleMarkerId;
  /** The words or signs behind it, for the card. */
  evidence: string[];
}

/** Group B (§3.4): where the report departs from the way the student usually writes. */
export function styleMarkers(now: Measured, profile: Profile): StyleMarker[] {
  const cfg = globalConfig.ai.possibleAi.style;
  const out: StyleMarker[] = [];
  const s = now.style;

  // A clean dramatic present from a student who tells stories in the past or mixes tenses.
  if (
    s.tense === 'PRESENT' &&
    (now.errorCats.TENSE ?? 0) === 0 &&
    profile.presentShare !== null &&
    profile.presentShare <= cfg.presentUsualShare
  )
    out.push({ id: 'TENSE', evidence: [] });

  const bookishCount = Math.round((s.bookish * now.words) / 100);
  if (bookishCount >= cfg.bookishMin && s.bookish >= cfg.bookishFactor * profile.bookish)
    out.push({ id: 'BOOKISH', evidence: s.bookishWords });

  if (
    profile.colloquial >= cfg.colloquialUsual &&
    s.colloquial === 0 &&
    now.words >= cfg.colloquialMinWords
  )
    out.push({ id: 'NO_COLLOQUIAL', evidence: [] });

  const newPunct = s.punct >= 1 && profile.punct === 0;
  const cleanMechanics =
    profile.mechanicsPer100 >= cfg.mechanicsUsual && (now.mechanicsPer100 ?? 0) === 0;
  if (newPunct || cleanMechanics) out.push({ id: 'PUNCT', evidence: newPunct ? ['—'] : [] });

  if (s.moral.length >= 1 && profile.moral === 0) out.push({ id: 'STRUCTURE', evidence: s.moral });

  if (
    s.sentenceLen >= cfg.sentenceLenMin &&
    profile.sentenceLen > 0 &&
    s.sentenceLen >= cfg.sentenceLenFactor * profile.sentenceLen
  )
    out.push({ id: 'LONG_SENTENCES', evidence: [] });

  return out;
}

export interface Verdict {
  flagged: boolean;
  /**
   * What made the card: two groups of three; a very clean report against a usual that is not
   * clean; or a very clean report of a student whose own reports have always been clean and
   * whom the teacher has not checked yet (`clean-profile`); or a very clean report of a
   * student who makes errors in the class sample (`sample`, §3.7 "the strong signal").
   */
  trigger: 'groups' | 'clean' | 'clean-profile' | 'sample' | null;
  groups: Array<'A' | 'B' | 'C'>;
  weight: number;
  errors: { now: number; usual: number; typicalGone: string[]; level?: number };
  markers: StyleMarker[];
  /** Above-level words that are new for the student. */
  aboveLevel: string[];
}

/**
 * §3.3: a card needs signals from two of the three groups (all three when there is no profile
 * yet); a student who rarely makes mistakes has no group A; a report with more errors than
 * usual never has it (§3.5 rule 5).
 */
export function judge(
  now: Measured,
  newAboveLevel: readonly string[],
  profile: Profile,
  opts: {
    /**
     * The teacher dismissed a clean card of this student and confirmed none: clean is how he
     * writes. Until a profile says so by itself, the level norm must not flag him again.
     */
    cleared?: boolean;
    /** Errors per 100 words usual for the student's level (`levelNorm`). */
    levelUsual?: number;
    /**
     * Another Possible AI card of this student was already raised this week, whatever was
     * decided on it: the checks that repeat by nature (`clean-profile`, `sample`) give one
     * card a week, not one per report.
     */
    pending?: boolean;
    /**
     * The teacher dismissed a `sample` card made with this very sample: he does write clean
     * at home. The signal stays off until a newer sample is entered.
     */
    sampleCleared?: boolean;
  } = {},
): Verdict {
  const cfg = globalConfig.ai.possibleAi;
  const usual = profile.errorsPer100;
  const a =
    usual >= cfg.errors.lowBaseline &&
    now.errorsPer100 <= cfg.errors.maxShare * usual &&
    usual - now.errorsPer100 >= cfg.errors.minDrop;
  const typicalGone = profile.typical.filter((cat) => (now.errorCats[cat] ?? 0) === 0);
  const markers = styleMarkers(now, profile);
  const b = markers.length >= cfg.style.minMarkers;
  const aboveLevel = [...new Set(newAboveLevel)];
  const c = aboveLevel.length >= cfg.aboveLevelWords;

  const groups: Array<'A' | 'B' | 'C'> = [];
  if (a) groups.push('A');
  if (b) groups.push('B');
  if (c) groups.push('C');
  const needed = profile.basis === 'level' ? 3 : cfg.minGroups;
  // A very clean report against a usual (or a level) that is not clean — a card by itself.
  const cleanText = now.words >= cfg.clean.minWords && now.errorsPer100 <= cfg.clean.maxErrors;
  const clean =
    cleanText && usual >= cfg.clean.minUsual && !(opts.cleared && profile.basis === 'level');
  // The student's own reports have always been this clean — which is also what a student who
  // never wrote them himself looks like. Text cannot tell the two apart, so the level norm is
  // the yardstick until the teacher has looked once: a dismissed card clears the student for
  // good, a confirmed one keeps the check on. One such card a week, so they do not pile up.
  // §3.7, the strong signal: he makes errors when he writes in class and none in the report.
  // A measured text of his own outweighs an earlier "false alarm" on a clean card, so
  // `cleared` is not asked; a "false alarm" on a card made with this sample is (`sampleCleared`).
  const sampleGap =
    cleanText &&
    profile.sample !== null &&
    profile.sample.errorsPer100 >= cfg.sample.minErrors &&
    !opts.sampleCleared &&
    !opts.pending;
  const cleanProfile =
    cfg.clean.verifyOwn &&
    // A class sample is the check itself: with one there is nothing left to verify.
    profile.sample === null &&
    cleanText &&
    profile.basis === 'profile' &&
    usual < cfg.clean.minUsual &&
    (opts.levelUsual ?? 0) >= cfg.clean.minUsual &&
    !opts.cleared &&
    !opts.pending;
  const byGroups = groups.length >= needed;

  // The groups first; inside the same number of groups — how far each sign went.
  const strength =
    (a ? ((usual - now.errorsPer100) / usual) * 3 + typicalGone.length * 0.5 : 0) +
    (b ? Math.min(markers.length, 5) * 0.6 : 0) +
    (c ? Math.min(aboveLevel.length, 8) * 0.375 : 0) +
    // Among clean reports a long one is the stronger: one clean sentence proves little.
    (clean ? Math.min(now.words, 300) / 100 : 0) +
    // A change against the student's own usual weighs more than a profile nobody checked.
    (cleanProfile ? Math.min(now.words, 300) / 200 : 0) +
    // The class sample is the strongest single sign: alone it ranks with two groups, above
    // every clean card; a longer clean report is the stronger one.
    (sampleGap ? 20 + Math.min(now.words, 300) / 100 : 0);
  return {
    flagged: byGroups || clean || cleanProfile || sampleGap,
    trigger: sampleGap
      ? 'sample'
      : byGroups
        ? 'groups'
        : clean
          ? 'clean'
          : cleanProfile
            ? 'clean-profile'
            : null,
    groups,
    weight: Math.round((groups.length * 10 + strength) * 100) / 100,
    errors: {
      now: now.errorsPer100,
      usual,
      typicalGone: a ? typicalGone : [],
      ...(cleanProfile && !byGroups && !clean ? { level: opts.levelUsual } : {}),
    },
    markers,
    aboveLevel,
  };
}

/**
 * The one or two neighbouring sentences with the most of what is "not his" — the words above
 * the level and the style shifts — and where to highlight them (§3.6).
 */
export function pickFragment(
  prose: string,
  aboveLevel: readonly string[],
): { text: string; marks: FragmentMark[] } | null {
  const cfg = globalConfig.ai.possibleAi.style;
  const sentences = sentencesOf(prose);
  if (sentences.length === 0) return null;
  const marksIn = (text: string): FragmentMark[] => {
    const marks: FragmentMark[] = [];
    for (const hit of findPhrases(text, aboveLevel)) marks.push({ ...span(hit), kind: 'level' });
    for (const hit of findPhrases(text, [...cfg.bookish, ...cfg.moral]))
      marks.push({ ...span(hit), kind: 'style' });
    const sign = /[—;]/g;
    let m: RegExpExecArray | null;
    while ((m = sign.exec(text)) !== null)
      marks.push({ start: m.index, end: m.index + 1, kind: 'style' });
    // A word above the level wins over a style mark at the same place; no overlaps.
    marks.sort((x, y) => x.start - y.start || (x.kind === 'level' ? -1 : 1));
    const out: FragmentMark[] = [];
    for (const mark of marks) {
      const last = out[out.length - 1];
      if (!last || mark.start >= last.end) out.push(mark);
    }
    return out;
  };
  let best: { text: string; marks: FragmentMark[] } | null = null;
  for (let i = 0; i < sentences.length; i += 1) {
    for (const width of [1, 2]) {
      const lastIdx = i + width - 1;
      if (lastIdx >= sentences.length) continue;
      const from = sentences[i].start;
      const to = sentences[lastIdx].start + sentences[lastIdx].text.length;
      const text = prose.slice(from, to).replace(/\s*\n\s*/g, ' ');
      if (text.length > 420) continue;
      const marks = marksIn(text);
      // One sentence is enough when the second adds nothing.
      if (!best || marks.length > best.marks.length) best = { text, marks };
    }
  }
  return best ?? { text: sentences[0].text.slice(0, 420), marks: [] };
}

function span(hit: { start: number; end: number }): { start: number; end: number } {
  return { start: hit.start, end: hit.end };
}

const QUOTED = /"[^"\n]{1,200}"|“[^”\n]{1,200}”|«[^»\n]{1,200}»/g;
const TOKEN = /[A-Za-z]+/g;

/**
 * Words of the prose that may count as "above the level": lower-cased, each once, in the order
 * they appear. Left out (§3.5 rule 6 and common sense): anything inside quotation marks — a
 * title, a citation; capitalised words in the middle of a sentence — names; words under four
 * letters.
 */
export function candidateWords(prose: string): string[] {
  const text = prose.replace(QUOTED, (q) => ' '.repeat(q.length));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const sentence of sentencesOf(text)) {
    let first = true;
    let m: RegExpExecArray | null;
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(sentence.text)) !== null) {
      const raw = m[0];
      const isFirst = first;
      first = false;
      if (raw.length < 4) continue;
      const followsApostrophe = /['’]/.test(sentence.text[m.index - 1] ?? '');
      if (followsApostrophe) continue;
      if (!isFirst && raw[0] === raw[0].toUpperCase()) continue;
      const word = raw.toLowerCase();
      if (seen.has(word)) continue;
      seen.add(word);
      out.push(word);
    }
  }
  return out;
}

/** Every word form of a text, lower-cased — what the student has already used before. */
export function usedWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.match(TOKEN) ?? []) out.add(raw.toLowerCase());
  return out;
}
