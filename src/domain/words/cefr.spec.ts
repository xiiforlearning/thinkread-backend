import { baseForms, cefrOf, cefrRank } from './cefr';
import { CefrLevel } from './word.enums';

describe('CEFR word list (ТЗ v3, group C)', () => {
  it('finds the dictionary form behind an inflected word', () => {
    expect(baseForms('underscores')).toContain('underscore');
    expect(baseForms('striking')).toContain('strike');
    expect(baseForms('tried')).toContain('try');
    expect(baseForms('stopped')).toContain('stop');
    expect(baseForms('seemingly')).toContain('seeming');
  });

  it('gives a simple word its own level whatever the ending', () => {
    expect(cefrOf('dogs')?.level).toBe(CefrLevel.A1);
    expect(cefrOf('Walked')?.level).toBe(CefrLevel.A1);
    expect(cefrOf('reveals')?.lemma).toBe('reveal');
  });

  it('a past form is the level of its verb, not of a rare homonym', () => {
    expect(cefrOf('found')?.lemma).toBe('find');
    expect(cefrRank(cefrOf('found')?.level ?? CefrLevel.C2)).toBeLessThanOrEqual(2);
    expect(cefrRank(cefrOf('fixed')?.level ?? CefrLevel.C2)).toBeLessThanOrEqual(3);
    expect(cefrOf('thought')?.lemma).toBe('think');
  });

  it('ranks the levels', () => {
    expect(cefrRank(CefrLevel.A1)).toBe(1);
    expect(cefrRank(CefrLevel.C2)).toBe(6);
    expect(cefrRank(cefrOf('ultimately')?.level ?? CefrLevel.A1)).toBeGreaterThanOrEqual(4);
  });

  it('does not guess a level for names, typos and words the list lacks', () => {
    expect(cefrOf('Dumbledore')).toBeNull();
    expect(cefrOf('soppose')).toBeNull();
    // Rare words go to the model's lexicon instead.
    expect(cefrOf('pivotal')).toBeNull();
  });
});
