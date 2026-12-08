import { globalConfig } from '../../config/global.config';
import { ReportMetrics } from '../flags/flag.enums';
import {
  buildProfile,
  candidateWords,
  isMeasured,
  judge,
  Measured,
  pickFragment,
  sampleNeed,
  styleMarkers,
} from './possible-ai.rules';
import { styleOf, tenseOf } from './style-markers';

/** A measured report of a student who writes with mistakes, in the past, with contractions. */
function usual(over: Partial<Measured> = {}): Measured {
  return {
    v: 3,
    words: 120,
    errorsPer100: 7.5,
    advanced: 0,
    errorCats: { ARTICLE: 4, TENSE: 3, PREPOSITION: 2, MECHANICS: 3 },
    mechanicsPer100: 2.5,
    style: {
      sentenceLen: 9,
      colloquial: 2.5,
      bookish: 0,
      bookishWords: [],
      punct: 0,
      moral: [],
      tense: 'PAST',
    },
    aboveLevel: [],
    ...over,
  };
}

/** The same student handing in a clean, grown-up text. */
function polished(over: Partial<Measured> = {}): Measured {
  return usual({
    errorsPer100: 0.9,
    errorCats: { SPELLING: 1 },
    mechanicsPer100: 0,
    style: {
      sentenceLen: 17,
      colloquial: 0,
      bookish: 2.5,
      bookishWords: ['however', 'ultimately', 'particularly'],
      punct: 1,
      moral: [],
      tense: 'PRESENT',
    },
    ...over,
  });
}

const five = [usual(), usual(), usual(), usual(), usual()];

describe('Possible AI rules (ТЗ v3 §3)', () => {
  it('builds the profile from the last five measured reports: the usual rate and typical errors', () => {
    const p = buildProfile([...five, usual({ errorsPer100: 100 })], 'INTERMEDIATE');
    expect(p).toMatchObject({
      basis: 'profile',
      reports: 5,
      errorsPer100: 7.5,
      typical: ['ARTICLE', 'TENSE', 'PREPOSITION'],
      presentShare: 0,
      punct: 0,
    });
  });

  it('with fewer than three reports the level norm is the baseline', () => {
    const p = buildProfile([usual(), usual()], 'PRE_INTERMEDIATE');
    // The norm itself is a config value measured on the school's reports.
    const norm = globalConfig.ai.possibleAi.levelNorms.PRE_INTERMEDIATE;
    expect(p).toMatchObject({
      basis: 'level',
      reports: 2,
      errorsPer100: norm.errorsPer100,
      sentenceLen: norm.sentenceLen,
      presentShare: null,
    });
  });

  it('only v3 metrics with enough prose are part of a profile', () => {
    const old: ReportMetrics = { words: 200, errorsPer100: 3, advanced: 0 };
    expect(isMeasured(old)).toBe(false);
    expect(isMeasured(usual({ words: 30 }))).toBe(false);
    expect(isMeasured(usual())).toBe(true);
    expect(isMeasured(null)).toBe(false);
  });

  it('three of three: fewer errors, a new style and new words above the level', () => {
    const v = judge(
      polished(),
      ['seemingly', 'pivotal', 'underscores'],
      buildProfile(five, 'INTERMEDIATE'),
    );
    expect(v.flagged).toBe(true);
    expect(v.groups).toEqual(['A', 'B', 'C']);
    expect(v.errors).toEqual({
      now: 0.9,
      usual: 7.5,
      typicalGone: ['ARTICLE', 'TENSE', 'PREPOSITION'],
    });
    expect(v.markers.map((m) => m.id)).toEqual([
      'TENSE',
      'BOOKISH',
      'NO_COLLOQUIAL',
      'PUNCT',
      'LONG_SENTENCES',
    ]);
  });

  it('one group is not a flag; two are', () => {
    const profile = buildProfile(five, 'INTERMEDIATE');
    // Only the errors dropped: the style is his own and there are no new words.
    const onlyA = judge(usual({ errorsPer100: 3, errorCats: {} }), [], profile);
    expect(onlyA.groups).toEqual(['A']);
    expect(onlyA.flagged).toBe(false);
    expect(onlyA.trigger).toBeNull();
    const ac = judge(
      usual({ errorsPer100: 3, errorCats: {} }),
      ['a', 'b', 'c'].map((x) => `${x}word`),
      profile,
    );
    expect(ac.groups).toEqual(['A', 'C']);
    expect(ac.flagged).toBe(true);
    expect(ac.trigger).toBe('groups');
  });

  it('a very clean report is a card by itself (08.12.2026: the confirmed cases had no second group)', () => {
    const profile = buildProfile(five, 'INTERMEDIATE');
    const clean = judge(usual({ errorsPer100: 0.8, errorCats: {} }), [], profile);
    expect(clean.groups).toEqual(['A']);
    expect(clean.flagged).toBe(true);
    expect(clean.trigger).toBe('clean');
    // Two groups still rank above one clean report; a longer clean text above a shorter one.
    const two = judge(
      usual({ errorsPer100: 3, errorCats: {} }),
      ['aword', 'bword', 'cword'],
      profile,
    );
    expect(two.weight).toBeGreaterThan(clean.weight);
    const longer = judge(usual({ errorsPer100: 0.8, errorCats: {}, words: 260 }), [], profile);
    expect(longer.weight).toBeGreaterThan(clean.weight);
  });

  it('clean is not a card when the text is short, not clean enough, or clean is his usual', () => {
    const profile = buildProfile(five, 'INTERMEDIATE');
    expect(judge(usual({ errorsPer100: 0, errorCats: {}, words: 45 }), [], profile).flagged).toBe(
      false,
    );
    expect(judge(usual({ errorsPer100: 1.6, errorCats: {} }), [], profile).flagged).toBe(false);
    const strong = buildProfile(
      [2.5, 3, 3.5].map((e) => usual({ errorsPer100: e })),
      'ADVANCED',
    );
    expect(judge(usual({ errorsPer100: 0, errorCats: {} }), [], strong).flagged).toBe(false);
  });

  it('a profile that is clean itself is checked against the level norm until the teacher decides', () => {
    // Every report so far is nearly clean: his own writing, or never his own — text cannot tell.
    const own = buildProfile(
      [0.4, 0.9, 1.2, 0.5, 2].map((e) => usual({ errorsPer100: e })),
      'ADVANCED',
    );
    const level = { levelUsual: 5.6 };
    const card = judge(usual({ errorsPer100: 0.5, errorCats: {} }), [], own, level);
    expect(card.flagged).toBe(true);
    expect(card.trigger).toBe('clean-profile');
    expect(card.errors).toMatchObject({ now: 0.5, usual: 1, level: 5.6 });
    // A real change against a usual that is not clean weighs more than an unchecked profile.
    const changed = judge(
      usual({ errorsPer100: 0.5, errorCats: {} }),
      [],
      buildProfile(five, 'ADVANCED'),
      level,
    );
    expect(changed.trigger).toBe('clean');
    expect(changed.weight).toBeGreaterThan(card.weight);

    const clean = usual({ errorsPer100: 0.5, errorCats: {} });
    // Dismissed once = his own writing: never again.
    expect(judge(clean, [], own, { ...level, cleared: true }).flagged).toBe(false);
    // One card a week: while one waits for the teacher, the next clean report adds none.
    expect(judge(clean, [], own, { ...level, pending: true }).flagged).toBe(false);
    // Not clean enough, or too short, is no card here either.
    expect(judge(usual({ errorsPer100: 1.8, errorCats: {} }), [], own, level).flagged).toBe(false);
    expect(
      judge(usual({ errorsPer100: 0, errorCats: {}, words: 45 }), [], own, level).flagged,
    ).toBe(false);
    // The switch.
    const cfg = globalConfig.ai.possibleAi.clean;
    cfg.verifyOwn = false;
    try {
      expect(judge(clean, [], own, level).flagged).toBe(false);
    } finally {
      cfg.verifyOwn = true;
    }
  });

  it('errors in class and none in the report is the strong signal; the usual stays the reports own (§3.7)', () => {
    // Five reports with next to no errors; in class he makes twelve per hundred words.
    const cleanReports = [0.4, 0.9, 0, 0.5, 0.2].map((e) => usual({ errorsPer100: e }));
    const inClass = usual({ errorsPer100: 12.1 });
    const profile = buildProfile(cleanReports, 'ADVANCED', inClass);
    expect(profile.basis).toBe('profile');
    // The class rate is not mixed into the usual: 0.4 is what his reports are like.
    expect(profile.errorsPer100).toBe(0.4);
    expect(profile.sample).toEqual({ errorsPer100: 12.1 });

    const report = usual({ errorsPer100: 0.3, errorCats: {} });
    const level = { levelUsual: 5.6 };
    const card = judge(report, [], profile, level);
    expect(card.flagged).toBe(true);
    expect(card.trigger).toBe('sample');
    expect(card.groups).toEqual([]);
    // Alone it ranks with two groups and above every clean card.
    const honest = buildProfile(five, 'ADVANCED');
    expect(card.weight).toBeGreaterThanOrEqual(20);
    expect(card.weight).toBeGreaterThan(judge(report, [], honest).weight);
    // An earlier "false alarm" on a clean card does not outweigh a measured text of his own…
    expect(judge(report, [], profile, { ...level, cleared: true }).trigger).toBe('sample');
    // …a "false alarm" on a card made with this very sample does: he writes clean at home.
    expect(judge(report, [], profile, { ...level, sampleCleared: true }).flagged).toBe(false);
    // One card a week, not one per clean report.
    expect(judge(report, [], profile, { ...level, pending: true }).flagged).toBe(false);
  });

  it('a class sample does not turn an unchanged report into a drop', () => {
    // He makes about three errors per hundred at home, always has; twelve in class.
    const steady = [2.8, 3.2, 3, 3.1, 2.9].map((e) => usual({ errorsPer100: e }));
    const withSample = buildProfile(steady, 'ADVANCED', usual({ errorsPer100: 12.1 }));
    expect(withSample.errorsPer100).toBe(3);
    // The same three errors, a dash and the present tense: one group (style), no card.
    const same = usual({
      errorsPer100: 3,
      style: { ...usual().style, punct: 1, tense: 'PRESENT' },
      errorCats: { ARTICLE: 2 },
    });
    const verdict = judge(same, [], withSample, { levelUsual: 5.6 });
    expect(verdict.groups).not.toContain('A');
    expect(verdict.flagged).toBe(false);
  });

  it('a clean class sample is the check itself: no "always clean" card for a student who writes clean in class', () => {
    const cleanReports = [0.4, 0.9, 0, 0.5, 0.2].map((e) => usual({ errorsPer100: e }));
    const report = usual({ errorsPer100: 0.3, errorCats: {} });
    const level = { levelUsual: 5.6 };
    expect(judge(report, [], buildProfile(cleanReports, 'ADVANCED'), level).trigger).toBe(
      'clean-profile',
    );
    const inClass = usual({ errorsPer100: 1.5 });
    expect(judge(report, [], buildProfile(cleanReports, 'ADVANCED', inClass), level).flagged).toBe(
      false,
    );
  });

  it('with a sample there is a profile from the first report; it weighs as three reports in the style', () => {
    const inClass = usual({
      errorsPer100: 9,
      errorCats: { ARTICLE: 1, TENSE: 2 },
      style: { ...usual().style, sentenceLen: 8, colloquial: 1 },
    });
    const alone = buildProfile([], 'INTERMEDIATE', inClass);
    expect(alone.basis).toBe('profile');
    expect(alone.reports).toBe(0);
    // No reports yet: no usual rate of his own, so no group A — style, words and the sample.
    expect(alone.errorsPer100).toBe(0);
    // One article error in class is a typical one: the sample counts three times.
    expect(alone.typical).toEqual(['TENSE', 'ARTICLE']);
    expect(alone.sentenceLen).toBe(8);
    // Two of three is enough, as with any profile of his own.
    const card = judge(polished(), ['x1word', 'x2word', 'x3word'], alone);
    expect(card.groups.length).toBeGreaterThanOrEqual(2);
    expect(card.flagged).toBe(true);

    const withReport = buildProfile(
      [usual({ style: { ...usual().style, sentenceLen: 16 } })],
      'INTERMEDIATE',
      inClass,
    );
    // (8 × 3 + 16) / 4
    expect(withReport.sentenceLen).toBe(10);
  });

  it('who should write a sample first: a confirmed card, always clean, an old sample, no profile', () => {
    const none = {
      fresh: false,
      expired: false,
      history: [] as ReturnType<typeof usual>[],
      confirmedCard: false,
      cleanProfileCard: false,
      cleared: false,
    };
    const honest = [usual(), usual(), usual()];
    const clean = [0.4, 0.9, 0].map((e) => usual({ errorsPer100: e }));
    expect(sampleNeed({ ...none, history: honest })).toBeNull();
    expect(sampleNeed({ ...none, history: honest, confirmedCard: true })).toBe('CONFIRMED');
    expect(sampleNeed({ ...none, history: clean })).toBe('ALWAYS_CLEAN');
    // The teacher said "his own writing": no sample is asked for.
    expect(sampleNeed({ ...none, history: clean, cleared: true })).toBeNull();
    expect(sampleNeed({ ...none, history: honest, expired: true })).toBe('EXPIRED');
    expect(sampleNeed({ ...none, history: [usual()] })).toBe('FEW_REPORTS');
    // A fresh sample answers every one of them.
    expect(sampleNeed({ ...none, history: clean, confirmedCard: true, fresh: true })).toBeNull();
  });

  it('a first report is judged against the level norm; a student the teacher cleared is not', () => {
    const level = buildProfile([], 'ADVANCED');
    const first = judge(usual({ errorsPer100: 0, errorCats: {} }), [], level);
    expect(first.flagged).toBe(true);
    expect(first.trigger).toBe('clean');
    expect(
      judge(usual({ errorsPer100: 0, errorCats: {} }), [], level, { cleared: true }).flagged,
    ).toBe(false);
    // Once he has a profile of his own, it decides — cleared or not.
    const own = buildProfile(five, 'ADVANCED');
    expect(
      judge(usual({ errorsPer100: 0, errorCats: {} }), [], own, { cleared: true }).flagged,
    ).toBe(true);
  });

  it('three of three weighs more than two of three, a deeper drop more than a shallow one', () => {
    const profile = buildProfile(five, 'INTERMEDIATE');
    const three = judge(polished(), ['x1word', 'x2word', 'x3word'], profile);
    const two = judge(polished(), [], profile);
    expect(two.groups).toEqual(['A', 'B']);
    expect(three.weight).toBeGreaterThan(two.weight);
    const shallow = judge(polished({ errorsPer100: 3.5 }), [], profile);
    expect(two.weight).toBeGreaterThan(shallow.weight);
  });

  it('more errors than usual is never a signal of group A (§3.5 rule 5: Sumayya, 25 Nov)', () => {
    const profile = buildProfile(
      [4.6, 4.6, 4.6].map((e) => usual({ errorsPer100: e })),
      'PRE_INTERMEDIATE',
    );
    const v = judge(usual({ errorsPer100: 10.6 }), [], profile);
    expect(v.groups).not.toContain('A');
    expect(v.flagged).toBe(false);
  });

  it('a student who rarely makes mistakes has no group A: B and C must both fire', () => {
    const clean = [1.2, 1.5, 1.0].map((e) => usual({ errorsPer100: e, errorCats: {} }));
    const profile = buildProfile(clean, 'ADVANCED');
    const v = judge(polished({ errorsPer100: 0 }), ['x1word', 'x2word', 'x3word'], profile);
    expect(v.groups).toEqual(['B', 'C']);
    expect(v.flagged).toBe(true);
    expect(judge(polished({ errorsPer100: 0 }), [], profile).flagged).toBe(false);
  });

  it('without a profile all three groups are needed', () => {
    const profile = buildProfile([usual()], 'PRE_INTERMEDIATE');
    // Two groups are not enough here (the report is not clean enough for the clean card).
    const twoGroups = judge(polished({ errorsPer100: 2.5 }), [], profile);
    expect(twoGroups.groups).toEqual(['A', 'B']);
    expect(twoGroups.flagged).toBe(false);
    // The tense marker needs a profile; the other markers still make group B.
    const all = judge(polished(), ['x1word', 'x2word', 'x3word'], profile);
    expect(all.groups).toEqual(['A', 'B', 'C']);
    expect(all.flagged).toBe(true);
  });

  it('the present tense is a marker only as a departure: a student who always writes in it is fine', () => {
    const present = five.map((m) => ({ ...m, style: { ...m.style, tense: 'PRESENT' as const } }));
    const markers = styleMarkers(polished(), buildProfile(present, 'ADVANCED'));
    expect(markers.map((m) => m.id)).not.toContain('TENSE');
  });
});

describe('style features counted by code (§3.4)', () => {
  const ai =
    'The story follows Jonas, a boy who lives in a seemingly perfect community. However, the ' +
    'author gradually reveals that this perfection comes at a high price — people have lost the ' +
    'ability to choose. Moreover, memory matters. Ultimately, this shows that freedom is pivotal.';
  const own =
    "I read 10 pages. It's about a boy and he didn't know about his family. And then he went " +
    "to the old man. But he can't tell anybody. So it was hard for him.";

  it('finds the bookish linkers, the dash and the moral in a polished text', () => {
    const s = styleOf(ai);
    expect(s.bookishWords).toEqual(
      expect.arrayContaining(['however', 'moreover', 'ultimately', 'pivotal']),
    );
    expect(s.punct).toBe(1);
    expect(s.moral).toEqual(['this shows that']);
    expect(s.colloquial).toBe(0);
    expect(s.tense).toBe('PRESENT');
  });

  it('finds the contractions and the simple starts in a student text', () => {
    const s = styleOf(own);
    expect(s.colloquial).toBeGreaterThan(5);
    expect(s.bookishWords).toEqual([]);
    expect(s.punct).toBe(0);
    expect(tenseOf(own)).toBe('PAST');
  });

  it('the model’s tense label wins over the heuristic', () => {
    expect(styleOf(own, 'MIXED').tense).toBe('MIXED');
  });

  it('candidate words skip quotes, names and short words', () => {
    const words = candidateWords(
      'I started a book called "The Giver and striking things". Then Jonas underscores the idea. It was big.',
    );
    expect(words).toEqual(
      expect.arrayContaining(['started', 'book', 'called', 'then', 'underscores', 'idea']),
    );
    expect(words).not.toContain('jonas');
    expect(words).not.toContain('striking');
    expect(words).not.toContain('big');
  });

  it('picks the sentences with the most highlights and marks them without overlaps', () => {
    const f = pickFragment(ai, ['seemingly', 'pivotal', 'reveals']);
    expect(f).not.toBeNull();
    const marked = (f?.marks ?? []).map((m) => `${m.kind}:${f?.text.slice(m.start, m.end)}`);
    expect(marked).toEqual(
      expect.arrayContaining(['level:seemingly', 'style:However', 'level:reveals', 'style:—']),
    );
    for (let i = 1; i < (f?.marks.length ?? 0); i += 1) {
      expect(f?.marks[i].start).toBeGreaterThanOrEqual(f?.marks[i - 1].end ?? 0);
    }
  });
});
