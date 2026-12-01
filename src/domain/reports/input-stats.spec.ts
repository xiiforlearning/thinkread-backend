import { cleanInput, inputView, mergeInput } from './input-stats';

const typed = {
  typingMs: 240_000,
  typedChars: 600,
  pastedChars: 0,
  pastes: 0,
  chunkChars: 0,
  maxChunk: 12,
  deletions: 40,
  sessions: 1,
  blocked: 0,
};

describe('input stats (the soft typing tracker)', () => {
  it('cleans whatever the client sent into non-negative integers', () => {
    expect(cleanInput(null)).toBeNull();
    expect(cleanInput('x')).toBeNull();
    expect(cleanInput({ typingMs: '1200.4', typedChars: -5, pastes: 'many', extra: 1 })).toEqual({
      typingMs: 1200,
      typedChars: 0,
      pastedChars: 0,
      pastes: 0,
      chunkChars: 0,
      maxChunk: 0,
      deletions: 0,
      sessions: 0,
      blocked: 0,
    });
  });

  it('adds the clarification answer to the first text; the largest chunk is the larger one', () => {
    const answer = { ...typed, typingMs: 60_000, typedChars: 100, pastedChars: 300, maxChunk: 300 };
    expect(mergeInput(typed, answer)).toMatchObject({
      typingMs: 300_000,
      typedChars: 700,
      pastedChars: 300,
      maxChunk: 300,
      sessions: 2,
    });
    expect(mergeInput(null, typed)).toBe(typed);
    expect(mergeInput(typed, null)).toBe(typed);
  });

  it('a typed report: nothing inserted, a human speed', () => {
    expect(inputView(typed)).toMatchObject({
      insertedShare: 0,
      charsPerMinute: 150,
      tooFast: false,
    });
  });

  it('a pasted report: the share of the text that was not typed', () => {
    const pasted = { ...typed, typedChars: 20, pastedChars: 480, pastes: 1, typingMs: 8_000 };
    expect(inputView(pasted)).toMatchObject({ insertedShare: 0.96, tooFast: false });
  });

  it('marks a speed no person reaches on a phone', () => {
    expect(inputView({ ...typed, typingMs: 30_000 })).toMatchObject({
      charsPerMinute: 1200,
      tooFast: true,
    });
    expect(inputView(null)).toBeNull();
  });
});
