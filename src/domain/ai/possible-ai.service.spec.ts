import type Anthropic from '@anthropic-ai/sdk';
import { GroupLevel } from '../groups/level';
import { Report, ReportType } from '../reports/report.entity';
import { Student } from '../students/student.entity';
import { ClassSample } from '../flags/class-sample.entity';
import { AI_REASON_TOOL_NAME, CLEAN_PROFILE_REASON } from './ai-reason.prompt';
import { LlmPort, LlmRequest } from './llm.port';
import { Measured } from './possible-ai.rules';
import { PossibleAiService } from './possible-ai.service';
import { REPORT_ERRORS_TOOL_NAME } from './report-errors.prompt';

const usage = { input_tokens: 1, output_tokens: 1 } as unknown as Anthropic.Usage;

const POLISHED =
  'I started reading a new book called "The Giver". In the first chapters, the author introduces Jonas, ' +
  'a boy who lives in a seemingly perfect community. However, the story gradually reveals that this ' +
  'perfection comes at a high price — people have lost the ability to choose. What I found particularly ' +
  'striking is that the author underscores the importance of memory and emotion. Ultimately, the growing ' +
  'awareness of Jonas becomes a pivotal moment that challenges everything he has known.\n\n' +
  'New words:\nseemingly — по-видимому';

const OWN =
  "I read 12 pages of the book. It's about a boy and he live in a town with his family. Yesterday he " +
  "go to the old man and he didn't knew what to say. And then the man give him a memory. But he can't " +
  'tell anybody about it. So it was very hard for him and he was sad all the day.';

function llm(answers: Record<string, Record<string, unknown>>): LlmPort & { calls: LlmRequest[] } {
  const calls: LlmRequest[] = [];
  return {
    calls,
    complete: async (request: LlmRequest) => {
      calls.push(request);
      const name = request.toolChoice?.type === 'tool' ? request.toolChoice.name : '';
      return {
        content: [{ type: 'tool_use', id: 't', name, input: answers[name] ?? {} }],
        stop_reason: 'tool_use',
        usage,
      } as unknown as Anthropic.Message;
    },
  };
}

function usual(): Measured {
  return {
    v: 3,
    words: 110,
    errorsPer100: 7,
    advanced: 0,
    errorCats: { TENSE: 4, AGREEMENT: 3, ARTICLE: 2 },
    mechanicsPer100: 1,
    style: {
      sentenceLen: 10,
      colloquial: 3,
      bookish: 0,
      bookishWords: [],
      punct: 0,
      moral: [],
      tense: 'PAST',
    },
    aboveLevel: [],
  };
}

function report(rawText: string, over: Partial<Report> = {}): Report {
  return Object.assign(new Report(), {
    id: 'r-new',
    studentId: 's1',
    type: ReportType.READING,
    rawText,
    parsed: { newWords: ['seemingly'] },
    createdAt: new Date('2026-11-25T10:00:00Z'),
    aiMetrics: null,
    inputStats: null,
    ...over,
  });
}

function earlier(n: number): Report[] {
  return Array.from({ length: n }, (_, i) =>
    report(OWN, {
      id: `r${i}`,
      aiMetrics: usual(),
      createdAt: new Date(`2026-11-${10 + i}T10:00:00Z`),
    }),
  );
}

function make(
  answers: Record<string, Record<string, unknown>>,
  history: Report[],
): {
  svc: PossibleAiService;
  model: ReturnType<typeof llm>;
  reports: Record<string, jest.Mock>;
  flags: Record<string, jest.Mock>;
  samples: Record<string, jest.Mock>;
} {
  const model = llm(answers);
  const reports = {
    setAiMetrics: jest.fn().mockResolvedValue(undefined),
    recentAny: jest.fn().mockResolvedValue(history),
  };
  const flags = {
    upsertPossibleAi: jest.fn().mockResolvedValue({ id: 'f1' }),
    aiDecisions: jest.fn().mockResolvedValue({
      confirmed: new Set<string>(),
      cleared: false,
      raised: [],
      sampleCleared: [],
    }),
  };
  const samples = {
    latestFor: jest.fn().mockResolvedValue(null),
    setMetrics: jest.fn().mockResolvedValue(undefined),
  };
  const svc = new PossibleAiService(
    model,
    { record: jest.fn().mockResolvedValue(undefined) } as never,
    reports as never,
    flags as never,
    { ownedLemmas: jest.fn().mockResolvedValue(new Set<string>()) } as never,
    { findMany: jest.fn().mockResolvedValue(new Map()) } as never,
    { aiModelAuthenticity: 'claude-haiku-4-5' } as never,
    {} as never,
    samples as never,
  );
  return { svc, model, reports, flags, samples };
}

const student = Object.assign(new Student(), {
  id: 's1',
  level: GroupLevel.INTERMEDIATE,
  dialogState: {},
});

describe('PossibleAiService (ТЗ v3 §3)', () => {
  it('measures by quotes found in the text: an invented quote is dropped, MECHANICS is counted apart', async () => {
    const { svc, model } = make(
      {
        [REPORT_ERRORS_TOOL_NAME]: {
          errors: [
            { quote: 'he live in a town', category: 'AGREEMENT', fix: 'he lives in a town' },
            { quote: 'Yesterday he go', category: 'TENSE', fix: 'Yesterday he went' },
            { quote: "he didn't knew", category: 'TENSE', fix: "he didn't know" },
            { quote: 'the man give him', category: 'AGREEMENT', fix: 'the man gives him' },
            { quote: 'all the day', category: 'ARTICLE', fix: 'all day' },
            { quote: 'this is not in the text', category: 'SPELLING', fix: 'x' },
            { quote: 'And then the man', category: 'MECHANICS', fix: 'Then the man' },
            { quote: 'he live in a town', category: 'AGREEMENT', fix: 'duplicate' },
          ],
          tense: 'MIXED',
          word_levels: [],
        },
      },
      [],
    );
    const m = await svc.measure(report(OWN), student);
    expect(m?.dropped).toBe(2);
    expect(m?.metrics.errorCats).toEqual({ AGREEMENT: 2, TENSE: 2, ARTICLE: 1, MECHANICS: 1 });
    // 5 language errors on the prose; the MECHANICS one is not in the rate.
    const words = m?.metrics.words ?? 0;
    expect(m?.metrics.errorsPer100).toBe(Math.round((5 / words) * 1000) / 10);
    expect(m?.metrics.mechanicsPer100).toBe(Math.round((1 / words) * 1000) / 10);
    expect(m?.metrics.style.tense).toBe('MIXED');
    expect(m?.metrics.v).toBe(3);
    // The model sees the prose only — never the list of new words, never the AI summary.
    const sent = JSON.parse(String(model.calls[0].messages[0].content)) as { text: string };
    expect(sent.text).toContain('he live in a town');
  });

  it('does not judge a report with less prose than the minimum', async () => {
    const { svc, model, reports, flags } = make({}, []);
    await svc.check(report('Read 5 pages. It was good.'), student);
    expect(model.calls).toHaveLength(0);
    expect(reports.setAiMetrics).not.toHaveBeenCalled();
    expect(flags.upsertPossibleAi).not.toHaveBeenCalled();
  });

  it('asks the model only for the level of words the open list does not know', async () => {
    const { svc, model } = make(
      { [REPORT_ERRORS_TOOL_NAME]: { errors: [], tense: 'PRESENT', word_levels: [] } },
      [],
    );
    await svc.measure(report(POLISHED), student);
    const sent = JSON.parse(String(model.calls[0].messages[0].content)) as {
      text: string;
      unknown_words: string[];
    };
    expect(sent.unknown_words).toEqual(expect.arrayContaining(['seemingly', 'pivotal']));
    expect(sent.unknown_words).not.toContain('community');
    expect(sent.unknown_words).not.toContain('jonas');
    expect(sent.text).not.toContain('по-видимому');
  });

  it('a clean, grown-up report from a student who writes with mistakes gets a card', async () => {
    const { svc, reports, flags } = make(
      {
        [REPORT_ERRORS_TOOL_NAME]: {
          errors: [],
          tense: 'PRESENT',
          word_levels: [
            { word: 'seemingly', cefr: 'C1' },
            { word: 'pivotal', cefr: 'C1' },
            { word: 'underscores', cefr: 'C1' },
            { word: 'striking', cefr: 'B2' },
          ],
        },
        [AI_REASON_TOOL_NAME]: { text: 'Текст заметно чище, чем он пишет обычно.' },
      },
      earlier(5),
    );
    await svc.check(report(POLISHED), student);

    expect(reports.setAiMetrics).toHaveBeenCalledWith('r-new', expect.objectContaining({ v: 3 }));
    expect(flags.upsertPossibleAi).toHaveBeenCalledTimes(1);
    const card = flags.upsertPossibleAi.mock.calls[0][0];
    expect(card.reason).toBe('Текст заметно чище, чем он пишет обычно.');
    const d = card.details.possibleAi;
    expect(d.groups).toEqual(['A', 'B', 'C']);
    expect(d.basis).toBe('profile');
    expect(d.errors).toMatchObject({ now: 0, usual: 7 });
    // "seemingly" is in the report's own New words list: it is not "above his level" (§3.5 rule 6).
    expect(d.aboveLevel).toEqual(expect.arrayContaining(['pivotal', 'underscores']));
    expect(d.aboveLevel).not.toContain('seemingly');
    expect(d.style.map((s: { id: string }) => s.id)).toEqual(
      expect.arrayContaining(['TENSE', 'BOOKISH', 'NO_COLLOQUIAL', 'PUNCT']),
    );
    // The fragment is cut from the report and the highlights point inside it.
    expect(POLISHED).toContain(d.fragment.text);
    for (const mark of d.fragment.marks)
      expect(mark.end).toBeLessThanOrEqual(d.fragment.text.length);
    expect(d.ask.length).toBeGreaterThan(0);
  });

  it('his own kind of report raises nothing, and the reason is not asked for', async () => {
    const { svc, model, flags } = make(
      {
        [REPORT_ERRORS_TOOL_NAME]: {
          errors: [
            { quote: 'he live in a town', category: 'AGREEMENT', fix: 'he lives in a town' },
            { quote: 'Yesterday he go', category: 'TENSE', fix: 'Yesterday he went' },
            { quote: "he didn't knew", category: 'TENSE', fix: "he didn't know" },
            { quote: 'the man give him', category: 'AGREEMENT', fix: 'the man gave him' },
          ],
          tense: 'PAST',
          word_levels: [],
        },
      },
      earlier(5),
    );
    await svc.check(report(OWN), student);
    expect(flags.upsertPossibleAi).not.toHaveBeenCalled();
    expect(model.calls).toHaveLength(1);
  });

  it('words the student used before are not "new" for him', async () => {
    const answers = {
      [REPORT_ERRORS_TOOL_NAME]: {
        errors: [],
        tense: 'PRESENT',
        word_levels: [
          { word: 'pivotal', cefr: 'C1' },
          { word: 'underscores', cefr: 'C1' },
          { word: 'seemingly', cefr: 'C1' },
        ],
      },
    };
    const history = earlier(5);
    history[0].rawText = `${OWN} It was a pivotal day and the teacher underscores it.`;
    const { svc } = make(answers, history);
    const measured = await svc.measure(report(POLISHED), student);
    const a = await svc.assess(report(POLISHED), student, measured as never);
    expect(a.verdict.aboveLevel).not.toContain('pivotal');
    expect(a.verdict.aboveLevel).not.toContain('underscores');
  });

  it('reports with a confirmed card are not part of the profile', async () => {
    const answers = {
      [REPORT_ERRORS_TOOL_NAME]: { errors: [], tense: 'PRESENT', word_levels: [] },
    };
    // Five earlier reports, three of them clean ones the teacher confirmed as not his own.
    const history = earlier(5);
    const clean = { ...usual(), errorsPer100: 0, errorCats: {} };
    for (const r of history.slice(0, 3)) r.aiMetrics = clean;
    const { svc, flags } = make(answers, history);
    const measured = await svc.measure(report(POLISHED), student);

    const mixed = await svc.assess(report(POLISHED), student, measured as never);
    expect(mixed.profile.errorsPer100).toBe(2.8);

    flags.aiDecisions.mockResolvedValue({
      confirmed: new Set(['r0', 'r1', 'r2']),
      cleared: false,
      raised: [],
      sampleCleared: [],
    });
    const own = await svc.assess(report(POLISHED), student, measured as never);
    // Only his own two reports are left: too few for a profile, the level norm is the base.
    expect(own.profile.basis).toBe('level');
    expect(own.profile.reports).toBe(2);
  });

  it('a very clean first report gets a card against the level norm; a dismissed one clears the student', async () => {
    const answers = {
      [REPORT_ERRORS_TOOL_NAME]: { errors: [], tense: 'PAST', word_levels: [] },
      [AI_REASON_TOOL_NAME]: { text: 'Текст почти без ошибок.' },
    };
    // No history at all: the report is compared with the norm of the level.
    const first = make(answers, []);
    await first.svc.check(report(OWN), student);
    expect(first.flags.upsertPossibleAi).toHaveBeenCalledTimes(1);
    const d = first.flags.upsertPossibleAi.mock.calls[0][0].details.possibleAi;
    expect(d.trigger).toBe('clean');
    expect(d.basis).toBe('level');
    expect(d.errors.now).toBe(0);

    // The teacher said "false alarm" on such a card: he writes clean himself.
    const cleared = make(answers, []);
    cleared.flags.aiDecisions.mockResolvedValue({
      confirmed: new Set<string>(),
      cleared: true,
      raised: [],
      sampleCleared: [],
    });
    await cleared.svc.check(report(OWN), student);
    expect(cleared.flags.upsertPossibleAi).not.toHaveBeenCalled();
  });

  it('a student whose reports were always clean gets one card a week until the teacher decides', async () => {
    const answers = {
      [REPORT_ERRORS_TOOL_NAME]: { errors: [], tense: 'PAST', word_levels: [] },
    };
    // Five earlier reports, all nearly clean: the profile itself is "clean".
    const history = earlier(5);
    for (const r of history) r.aiMetrics = { ...usual(), errorsPer100: 0.6, errorCats: {} };
    const first = make(answers, history);
    const complete = jest.spyOn((first.svc as unknown as { llm: LlmPort }).llm, 'complete');
    await first.svc.check(report(OWN), student);
    expect(first.flags.upsertPossibleAi).toHaveBeenCalledTimes(1);
    const call = first.flags.upsertPossibleAi.mock.calls[0][0];
    expect(call.details.possibleAi.trigger).toBe('clean-profile');
    expect(call.details.possibleAi.basis).toBe('profile');
    expect(call.details.possibleAi.errors.level).toBeGreaterThanOrEqual(4);
    // The sentence is fixed: one call measured the report, none worded the reason.
    expect(call.reason).toBe(CLEAN_PROFILE_REASON);
    expect(complete).toHaveBeenCalledTimes(1);

    // A card of this week still waits: the next clean report adds no second one...
    const waiting = make(answers, history);
    const now = report(OWN);
    waiting.flags.aiDecisions.mockResolvedValue({
      confirmed: new Set<string>(),
      cleared: false,
      raised: [{ reportId: 'other', at: now.createdAt }],
      sampleCleared: [],
    });
    await waiting.svc.check(now, student);
    expect(waiting.flags.upsertPossibleAi).not.toHaveBeenCalled();

    // ...a card left from an earlier week does not hold the student back for ever.
    const old = make(answers, history);
    old.flags.aiDecisions.mockResolvedValue({
      confirmed: new Set<string>(),
      cleared: false,
      raised: [{ reportId: 'other', at: new Date(now.createdAt.getTime() - 14 * 86_400_000) }],
      sampleCleared: [],
    });
    await old.svc.check(now, student);
    expect(old.flags.upsertPossibleAi).toHaveBeenCalledTimes(1);

    // "False alarm" once: clean is his own writing, the check is off for him.
    const cleared = make(answers, history);
    cleared.flags.aiDecisions.mockResolvedValue({
      confirmed: new Set<string>(),
      cleared: true,
      raised: [],
      sampleCleared: [],
    });
    await cleared.svc.check(now, student);
    expect(cleared.flags.upsertPossibleAi).not.toHaveBeenCalled();
  });

  it('the class sample: errors in class and none in the report is a card, whatever the earlier reports say (§3.7)', async () => {
    const answers = {
      [REPORT_ERRORS_TOOL_NAME]: { errors: [], tense: 'PAST', word_levels: [] },
    };
    // Five earlier reports, all nearly clean — and a sample from class with many errors.
    const history = earlier(5);
    for (const r of history) r.aiMetrics = { ...usual(), errorsPer100: 0.6, errorCats: {} };
    const sample = Object.assign(new ClassSample(), {
      id: 'cs1',
      studentId: 's1',
      text: 'Yesterday we was read a story about boy who go to the forest and he find old house there.',
      writtenOn: '2026-11-20',
      metrics: { ...usual(), errorsPer100: 12.1 },
    });
    const { svc, flags, samples, model } = make(answers, history);
    samples.latestFor.mockResolvedValue(sample);
    const complete = jest.spyOn(model, 'complete');
    await svc.check(report(OWN), student);
    expect(flags.upsertPossibleAi).toHaveBeenCalledTimes(1);
    const call = flags.upsertPossibleAi.mock.calls[0][0];
    expect(call.details.possibleAi.trigger).toBe('sample');
    expect(call.details.possibleAi.sample).toEqual({
      writtenOn: '2026-11-20',
      words: usual().words,
      errorsPer100: 12.1,
    });
    // The usual stays the reports' own: the class rate is shown next to it, not mixed in.
    expect(call.details.possibleAi.errors.usual).toBe(0.6);
    expect(call.reason).toContain('12,1 на 100 слов');
    expect(complete).toHaveBeenCalledTimes(1);

    // A sample older than the limit no longer sets the norm: back to "always clean".
    const old = make(answers, history);
    old.samples.latestFor.mockResolvedValue(
      Object.assign(new ClassSample(), { ...sample, writtenOn: '2026-06-01' }),
    );
    await old.svc.check(report(OWN), student);
    expect(old.flags.upsertPossibleAi.mock.calls[0][0].details.possibleAi.trigger).toBe(
      'clean-profile',
    );

    // "False alarm" on a card made with this sample: he does write clean at home — off.
    const dismissed = make(answers, history);
    dismissed.samples.latestFor.mockResolvedValue(sample);
    dismissed.flags.aiDecisions.mockResolvedValue({
      confirmed: new Set<string>(),
      cleared: false,
      raised: [],
      sampleCleared: ['2026-11-20'],
    });
    await dismissed.svc.check(report(OWN), student);
    expect(dismissed.flags.upsertPossibleAi).not.toHaveBeenCalled();

    // One card a week, decided or not: a second clean report of the week adds none.
    const again = make(answers, history);
    again.samples.latestFor.mockResolvedValue(sample);
    const second = report(OWN);
    again.flags.aiDecisions.mockResolvedValue({
      confirmed: new Set<string>(),
      cleared: false,
      raised: [{ reportId: 'other', at: second.createdAt }],
      sampleCleared: [],
    });
    await again.svc.check(second, student);
    expect(again.flags.upsertPossibleAi).not.toHaveBeenCalled();

    // A clean sample: he writes like this in class too — no card at all.
    const clean = make(answers, history);
    clean.samples.latestFor.mockResolvedValue(
      Object.assign(new ClassSample(), {
        ...sample,
        metrics: { ...usual(), errorsPer100: 1.2 },
      }),
    );
    await clean.svc.check(report(OWN), student);
    expect(clean.flags.upsertPossibleAi).not.toHaveBeenCalled();
  });

  it('a class sample is measured like a report and the metrics are stored on it', async () => {
    const { svc, samples } = make(
      {
        [REPORT_ERRORS_TOOL_NAME]: {
          errors: [{ quote: 'we was read', category: 'AGREEMENT' }],
          tense: 'PAST',
          word_levels: [],
        },
      },
      [],
    );
    const text =
      'Yesterday we was read a story about a boy. He lives near the forest and every day he goes there with his dog. One day they find an old house. Nobody lives in it, but the door is open and they decide to look inside.';
    const sample = Object.assign(new ClassSample(), { id: 'cs1', studentId: 's1', text });
    const metrics = await svc.measureSample(sample, student);
    expect(metrics?.v).toBe(3);
    expect(metrics?.errorCats).toEqual({ AGREEMENT: 1 });
    expect(samples.setMetrics).toHaveBeenCalledWith('cs1', metrics);

    // Three runs, the middle one is kept: 2, 0 and 1 errors found — the run with one wins.
    const answers = [2, 0, 1].map((n) => ({
      errors: [
        { quote: 'we was read', category: 'AGREEMENT' },
        { quote: 'they find', category: 'TENSE' },
      ].slice(0, n),
      tense: 'PAST',
      word_levels: [],
    }));
    const wobbly = make({}, []);
    let call = 0;
    (wobbly.svc as unknown as { llm: LlmPort }).llm = {
      complete: async () =>
        ({
          content: [
            { type: 'tool_use', id: 't', name: REPORT_ERRORS_TOOL_NAME, input: answers[call++] },
          ],
          usage: { input_tokens: 1, output_tokens: 1 },
        }) as never,
    };
    const middle = await wobbly.svc.measureSample(sample, student);
    expect(call).toBe(3);
    expect(middle?.errorCats).toEqual({ AGREEMENT: 1 });

    // Too short to measure: kept, marked unmeasured.
    const short = Object.assign(new ClassSample(), {
      id: 'cs2',
      studentId: 's1',
      text: 'We was read.',
    });
    expect(await svc.measureSample(short, student)).toBeNull();
    expect(samples.setMetrics).toHaveBeenLastCalledWith('cs2', null);
  });

  it('falls back to the rule-based sentence when the reason call fails', async () => {
    const { svc } = make({}, []);
    (svc as unknown as { llm: LlmPort }).llm = {
      complete: async () => {
        throw new Error('down');
      },
    };
    const text = await svc.reason(student, {
      groups: ['A', 'C'],
      weight: 23,
      basis: 'profile',
      profileReports: 5,
      errors: { now: 0.5, usual: 7, typicalGone: ['TENSE'] },
      aboveLevel: ['pivotal', 'underscores', 'striking'],
      style: [],
      fragment: null,
      ask: [],
      errorQuotes: [],
    });
    expect(text).toContain('ошибок почти нет');
    expect(text).toContain('много слов выше его уровня');
  });
});
