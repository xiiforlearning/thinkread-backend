import { globalConfig } from '../../config/global.config';
import { SettingsService, validateSetting } from './settings.service';

function make(rows: Array<{ key: string; value: unknown }> = []): {
  svc: SettingsService;
  repo: { save: jest.Mock };
} {
  const stored = new Map(
    rows.map((r) => [r.key, { ...r, updatedAt: new Date('2026-10-01T00:00:00Z') }]),
  );
  const repo = {
    find: jest.fn(async () => [...stored.values()]),
    create: jest.fn((x: { key: string; value: unknown }) => x),
    save: jest.fn(async (x: { key: string; value: unknown }) => {
      stored.set(x.key, { ...x, updatedAt: new Date() });
      return x;
    }),
    delete: jest.fn(async ({ key }: { key: string }) => {
      stored.delete(key);
    }),
  };
  return { svc: new SettingsService(repo as never), repo };
}

describe('validateSetting', () => {
  it('accepts values inside the rule and rejects the rest', () => {
    expect(validateSetting('norms.readingPerWeek', 4)).toBe(4);
    expect(validateSetting('reminders.cardsTime', '09:30')).toBe('09:30');
    expect(validateSetting('ai.spotCheckProbability', 0.5)).toBe(0.5);
    expect(() => validateSetting('norms.readingPerWeek', 2.5)).toThrow();
    expect(() => validateSetting('norms.readingPerWeek', 99)).toThrow();
    expect(() => validateSetting('reminders.cardsTime', '25:00')).toThrow();
    expect(() => validateSetting('nope.key', 1)).toThrow();
    expect(() => validateSetting('norms.readingPerWeek', '3')).toThrow();
    expect(validateSetting('norms.startsOn', '2026-10-26')).toBe('2026-10-26');
    expect(validateSetting('norms.startsOn', '')).toBe('');
    expect(() => validateSetting('norms.startsOn', '26.10.2026')).toThrow();
    expect(() => validateSetting('norms.startsOn', '2026-13-40')).toThrow();
  });
});

describe('Possible AI thresholds as owner settings', () => {
  const saved = { ...globalConfig.ai.possibleAi, style: { ...globalConfig.ai.possibleAi.style } };
  afterEach(() => {
    globalConfig.ai.possibleAi.aboveLevelWords = saved.aboveLevelWords;
    globalConfig.ai.possibleAi.style.minMarkers = saved.style.minMarkers;
  });

  it('accepts the four thresholds inside their ranges only', () => {
    expect(validateSetting('ai.possibleAi.weeklyLimit', 8)).toBe(8);
    expect(validateSetting('ai.possibleAi.aboveLevelWords', 2)).toBe(2);
    expect(validateSetting('ai.possibleAi.style.minMarkers', 1)).toBe(1);
    expect(validateSetting('ai.possibleAi.errors.minDrop', 2.5)).toBe(2.5);
    expect(validateSetting('ai.possibleAi.clean.maxErrors', 1.5)).toBe(1.5);
    expect(() => validateSetting('ai.possibleAi.clean.maxErrors', 4)).toThrow();
    expect(() => validateSetting('ai.possibleAi.weeklyLimit', 0)).toThrow();
    expect(() => validateSetting('ai.possibleAi.aboveLevelWords', 1.5)).toThrow();
    expect(() => validateSetting('ai.possibleAi.style.minMarkers', 9)).toThrow();
    expect(() => validateSetting('ai.possibleAi.errors.minDrop', 0)).toThrow();
    // The rest of the rule stays in code.
    expect(() => validateSetting('ai.possibleAi.minGroups', 1)).toThrow();
    expect(() => validateSetting('ai.possibleAi.errors.maxShare', 0.9)).toThrow();
  });

  it('an override reaches the nested config the rules read', async () => {
    const { svc } = make();
    await svc.update({ 'ai.possibleAi.aboveLevelWords': 2, 'ai.possibleAi.style.minMarkers': 3 });
    expect(globalConfig.ai.possibleAi.aboveLevelWords).toBe(2);
    expect(globalConfig.ai.possibleAi.style.minMarkers).toBe(3);
    await svc.reset('ai.possibleAi.aboveLevelWords');
    expect(globalConfig.ai.possibleAi.aboveLevelWords).toBe(saved.aboveLevelWords);
  });
});

describe('SettingsService', () => {
  const original = globalConfig.norms.readingPerWeek;
  afterEach(() => {
    globalConfig.norms.readingPerWeek = original;
  });

  it('applies stored overrides into globalConfig at boot and skips invalid ones', async () => {
    const { svc } = make([
      { key: 'norms.readingPerWeek', value: 4 },
      { key: 'norms.listeningPerWeek', value: 'bad' },
    ]);
    await svc.onModuleInit();
    expect(globalConfig.norms.readingPerWeek).toBe(4);
    expect(globalConfig.norms.listeningPerWeek).toBe(3);
  });

  it('update stores, applies and reports the override; reset returns to the default', async () => {
    const { svc, repo } = make();
    const views = await svc.update({ 'norms.readingPerWeek': 5 });
    expect(globalConfig.norms.readingPerWeek).toBe(5);
    const view = views.find((v) => v.key === 'norms.readingPerWeek');
    expect(view).toMatchObject({ value: 5, default: original, overridden: true });
    expect(repo.save).toHaveBeenCalledWith({ key: 'norms.readingPerWeek', value: 5 });

    const after = await svc.reset('norms.readingPerWeek');
    expect(globalConfig.norms.readingPerWeek).toBe(original);
    expect(after.find((v) => v.key === 'norms.readingPerWeek')).toMatchObject({
      overridden: false,
    });
  });

  it('rejects the whole patch when one key is invalid', async () => {
    const { svc, repo } = make();
    await expect(
      svc.update({ 'norms.readingPerWeek': 4, 'norms.cardsPerDay': -1 }),
    ).rejects.toThrow();
    expect(repo.save).not.toHaveBeenCalled();
    expect(globalConfig.norms.readingPerWeek).toBe(original);
  });
});
