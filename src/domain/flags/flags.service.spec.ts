import { globalConfig } from '../../config/global.config';
import { FlagKind, FlagStatus, SpotCheckVerdict } from './flag.enums';
import { FlagsService } from './flags.service';

function make(): {
  svc: FlagsService;
  flags: { findOne: jest.Mock; create: jest.Mock; save: jest.Mock };
  spotChecks: { findOne: jest.Mock; save: jest.Mock };
} {
  const flags = {
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((x: unknown) => x),
    save: jest.fn(async (x: unknown) => x),
  };
  const check = {
    id: 'sc1',
    studentId: 's1',
    reportId: 'r1',
    question: 'Чем закончилось?',
    answer: null,
    verdict: null,
    askedAt: null,
    answeredAt: null,
  };
  const spotChecks = {
    findOne: jest.fn().mockResolvedValue(check),
    save: jest.fn(async (x: unknown) => x),
  };
  return { svc: new FlagsService(flags as never, spotChecks as never), flags, spotChecks };
}

describe('FlagsService', () => {
  // These are the rules of the kinds switched off by ТЗ v3 §2: the tests run with them in use.
  let savedKinds: string[];
  beforeAll(() => {
    savedKinds = globalConfig.flags.activeKinds;
    globalConfig.flags.activeKinds = Object.values(FlagKind);
  });
  afterAll(() => {
    globalConfig.flags.activeKinds = savedKinds;
  });

  it('does not duplicate a NEW flag of the same kind for the same report', async () => {
    const { svc, flags } = make();
    flags.findOne.mockResolvedValueOnce({ id: 'existing', kind: FlagKind.FORWARDED, kinds: [] });
    const res = await svc.raise({
      studentId: 's1',
      reportId: 'r1',
      kind: FlagKind.FORWARDED,
      reason: 'x',
    });
    expect(res).toMatchObject({ id: 'existing' });
    expect(flags.save).not.toHaveBeenCalled();
  });

  it('a second signal on the same report joins the open card instead of opening another', async () => {
    const { svc, flags } = make();
    flags.findOne.mockResolvedValueOnce({
      id: 'card',
      kind: FlagKind.GENERIC_RETELLING,
      kinds: [FlagKind.GENERIC_RETELLING],
      reason: 'Общие слова.',
      details: { reasons: { GENERIC_RETELLING: 'Общие слова.' } },
    });
    const res = await svc.raise({
      studentId: 's1',
      reportId: 'r1',
      kind: FlagKind.REPEATED_RETELLING,
      reason: 'Повторяет отчёт от 1 окт.',
      claims: [{ statement: 'тот же эпизод', quote: 'the cat turned into a woman' }],
      details: { metrics: { words: 120, errorsPer100: 4.2, advanced: 0 } },
    });
    expect(res?.kinds).toEqual([FlagKind.GENERIC_RETELLING, FlagKind.REPEATED_RETELLING]);
    expect(res?.reason).toBe('Общие слова.\nПовторяет отчёт от 1 окт.');
    expect(res?.details).toEqual({
      reasons: {
        GENERIC_RETELLING: 'Общие слова.',
        REPEATED_RETELLING: 'Повторяет отчёт от 1 окт.',
      },
      claims: {
        REPEATED_RETELLING: [{ statement: 'тот же эпизод', quote: 'the cat turned into a woman' }],
      },
      metrics: { words: 120, errorsPer100: 4.2, advanced: 0 },
    });
    expect(flags.save).toHaveBeenCalledTimes(1);
  });

  it('creates a NEW flag otherwise', async () => {
    const { svc, flags } = make();
    await svc.raise({
      studentId: 's1',
      reportId: null,
      kind: FlagKind.NORM_MISSED_WEEK,
      reason: 'x',
    });
    expect(flags.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: FlagStatus.NEW,
        kinds: [FlagKind.NORM_MISSED_WEEK],
        details: { reasons: { NORM_MISSED_WEEK: 'x' } },
      }),
    );
  });

  it('stores a spot-check answer; a non-OK verdict raises SPOT_CHECK_FAILED', async () => {
    const { svc, flags, spotChecks } = make();
    const now = new Date();

    const ok = await svc.answerSpotCheck('sc1', 'it ended well', SpotCheckVerdict.OK, now);
    expect(ok.answeredAt).toBe(now);
    expect(ok.askedAt).toBe(now);
    expect(flags.save).not.toHaveBeenCalled();

    spotChecks.findOne.mockResolvedValueOnce({ ...ok, answeredAt: null, verdict: null });
    await svc.answerSpotCheck('sc1', 'dunno', SpotCheckVerdict.VAGUE, now, 'it ended well');
    expect(flags.save).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: FlagKind.SPOT_CHECK_FAILED,
        reportId: 'r1',
        details: expect.objectContaining({
          spotCheck: {
            question: 'Чем закончилось?',
            answer: 'dunno',
            verdict: SpotCheckVerdict.VAGUE,
            quote: 'it ended well',
          },
        }),
      }),
    );
  });

  it('throws NOT_FOUND for an unknown spot check', async () => {
    const { svc, spotChecks } = make();
    spotChecks.findOne.mockResolvedValueOnce(null);
    await expect(
      svc.answerSpotCheck('nope', null, SpotCheckVerdict.NO_ANSWER, new Date()),
    ).rejects.toMatchObject({
      code: '313002',
    });
  });

  it('a switched-off kind raises nothing (ТЗ v3 §2)', async () => {
    const { svc, flags } = make();
    globalConfig.flags.activeKinds = ['POSSIBLE_AI'];
    try {
      const res = await svc.raise({
        studentId: 's1',
        reportId: 'r1',
        kind: FlagKind.GENERIC_RETELLING,
        reason: 'x',
      });
      expect(res).toBeNull();
      expect(flags.findOne).not.toHaveBeenCalled();
      expect(flags.save).not.toHaveBeenCalled();
    } finally {
      globalConfig.flags.activeKinds = Object.values(FlagKind);
    }
  });

  it('Possible AI is its own card: created once, refreshed while NEW, left alone once decided', async () => {
    const { svc, flags } = make();
    const details = { possibleAi: { groups: ['A', 'C'], weight: 2.4 } } as never;
    const created = await svc.upsertPossibleAi({
      studentId: 's1',
      reportId: 'r1',
      reason: 'Текст чище обычного.',
      details,
    });
    expect(created).toMatchObject({
      kind: FlagKind.POSSIBLE_AI,
      kinds: [FlagKind.POSSIBLE_AI],
      status: FlagStatus.NEW,
      reason: 'Текст чище обычного.',
    });

    flags.findOne.mockResolvedValueOnce({ id: 'c', status: FlagStatus.NEW, details: {} });
    const refreshed = await svc.upsertPossibleAi({
      studentId: 's1',
      reportId: 'r1',
      reason: 'Новая причина.',
      details,
    });
    expect(refreshed).toMatchObject({ id: 'c', reason: 'Новая причина.' });

    flags.save.mockClear();
    flags.findOne.mockResolvedValueOnce({ id: 'c', status: FlagStatus.CONFIRMED, reason: 'old' });
    const decided = await svc.upsertPossibleAi({
      studentId: 's1',
      reportId: 'r1',
      reason: 'Ещё раз.',
      details,
    });
    expect(decided).toMatchObject({ id: 'c', reason: 'old' });
    expect(flags.save).not.toHaveBeenCalled();
  });

  it('the weekly limit keeps the strongest Possible AI cards and folds the rest (ТЗ v3 §3.3)', async () => {
    const { svc } = make();
    const limit = globalConfig.ai.possibleAi.weeklyLimit;
    const card = (
      id: string,
      weight: number,
      status = FlagStatus.NEW,
      day = '24',
    ): Record<string, unknown> => ({
      id,
      kind: FlagKind.POSSIBLE_AI,
      status,
      createdAt: new Date(`2026-11-${day}T08:00:00Z`),
      details: { possibleAi: { weight } },
    });
    // One week: two cards already decided and limit+1 new ones of rising weight.
    const decided = [card('d1', 1, FlagStatus.CONFIRMED), card('d2', 1, FlagStatus.DISMISSED)];
    const fresh = Array.from({ length: limit + 1 }, (_, i) => card(`n${i}`, 20 + i));
    // Another week has a single weak card: its own limit, so it is shown.
    const other = card('o1', 1, FlagStatus.NEW, '17');
    const all = [...decided, ...fresh, other];
    jest.spyOn(svc, 'possibleAiBetween').mockResolvedValue(all as never);

    const over = await svc.overLimitIds(all as never, 'Asia/Tashkent');

    // limit − 2 decided places are left: the weakest three new cards are folded.
    expect([...over].sort()).toEqual(['n0', 'n1', 'n2']);
    expect(over.has('o1')).toBe(false);
    expect(over.has('d1')).toBe(false);
  });

  it('cards of other kinds are never folded', async () => {
    const { svc } = make();
    const spy = jest.spyOn(svc, 'possibleAiBetween');
    const over = await svc.overLimitIds(
      [{ id: 'x', kind: FlagKind.GENERIC_RETELLING, status: FlagStatus.NEW }] as never,
      'Asia/Tashkent',
    );
    expect(over.size).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });
});
