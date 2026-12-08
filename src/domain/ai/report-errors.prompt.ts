import type Anthropic from '@anthropic-ai/sdk';

export const REPORT_ERRORS_TOOL_NAME = 'report_errors';

/**
 * The error categories of ТЗ v3 (group A: "his typical mistakes — articles, prepositions,
 * tenses — are gone"). MECHANICS (capital letters, full stops, run-on sentences) is counted
 * apart: it says how the text was typed, not how well the student knows English.
 */
export const ERROR_CATEGORIES = [
  'ARTICLE',
  'PREPOSITION',
  'TENSE',
  'AGREEMENT',
  'SPELLING',
  'WORD_ORDER',
  'WORD_FORM',
  'WORD_CHOICE',
  'MECHANICS',
] as const;
export type ErrorCategory = (typeof ERROR_CATEGORIES)[number];

export const NARRATIVE_TENSES = ['PAST', 'PRESENT', 'MIXED'] as const;
export type NarrativeTense = (typeof NARRATIVE_TENSES)[number];

export interface CitedError {
  /** Exact fragment of the text with the error, 2–6 words. */
  quote: string;
  category: ErrorCategory;
  /** The same fragment corrected. */
  fix: string;
}

/**
 * Measurements, not a verdict: every language error of the prose with an exact quote and a
 * category, the tense the retelling is told in, and the CEFR level of the few words the open
 * word list does not know. Code verifies the quotes, counts and compares with the profile.
 */
export interface ReportErrors {
  errors: CitedError[];
  tense: NarrativeTense;
  word_levels: Array<{ word: string; cefr: string | null }>;
}

export const REPORT_ERRORS_TOOL: Anthropic.Tool = {
  name: REPORT_ERRORS_TOOL_NAME,
  description: 'Языковые ошибки связного текста студента с точными цитатами и категориями.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      errors: {
        type: 'array',
        description:
          'Каждая ошибка отдельно: дословный фрагмент 2–6 слов, категория, исправленный фрагмент.',
        items: {
          type: 'object',
          properties: {
            quote: { type: 'string', description: 'Дословный фрагмент текста с ошибкой' },
            category: { type: 'string', enum: [...ERROR_CATEGORIES] },
            fix: { type: 'string', description: 'Тот же фрагмент без ошибки' },
          },
          required: ['quote', 'category', 'fix'],
          additionalProperties: false,
        },
      },
      tense: {
        type: 'string',
        enum: [...NARRATIVE_TENSES],
        description: 'В каком времени идёт пересказ событий',
      },
      word_levels: {
        type: 'array',
        description: 'Уровень CEFR каждого слова из unknown_words; null — имя, опечатка, не слово',
        items: {
          type: 'object',
          properties: {
            word: { type: 'string' },
            cefr: { type: ['string', 'null'], description: 'A1, A2, B1, B2, C1, C2 или null' },
          },
          required: ['word', 'cefr'],
          additionalProperties: false,
        },
      },
    },
    required: ['errors', 'tense', 'word_levels'],
    additionalProperties: false,
  },
};

/** Stable — cached. */
export const REPORT_ERRORS_SYSTEM_PROMPT = `Ты корректор школы английского. На входе JSON: text — связный английский текст отчёта студента о прочитанном или прослушанном (список новых слов уже убран), unknown_words — несколько слов из этого текста, уровень которых нужно определить.

Ты ничего не оцениваешь и не делаешь выводов о студенте. Ты измеряешь: находишь языковые ошибки, называешь время повествования и уровень слов. Каждая цитата проверяется по тексту автоматически, и цитата, которой нет в тексте, выбрасывается. Поэтому цитируй дословно, вместе с ошибкой.

Как искать ошибки. Иди по тексту предложение за предложением, от начала до конца, не пропуская ни одного. В каждом предложении отметь каждую ошибку отдельной записью. Один и тот же тип ошибки в разных местах — это разные записи. Одно место — одна запись, даже если ошибку можно описать двумя способами: выбери главную категорию.

Категории:
- ARTICLE — пропущен, лишний или неверный артикль (a/an/the): «he is teacher», «the my friend».
- PREPOSITION — пропущен, лишний или неверный предлог: «listen music», «depends from».
- TENSE — неверное время или форма времени: «yesterday he go», «he didn't went», прошедшее и настоящее вперемешку внутри одного рассказа о тех же событиях.
- AGREEMENT — согласование подлежащего и сказуемого, число: «he don't», «she have», «two book», «peoples is».
- SPELLING — орфография обычных слов: «becouse», «frend», «seas» вместо «sees».
- WORD_ORDER — порядок слов: «I very like it», «what he is doing?» в прямом вопросе.
- WORD_FORM — неверная форма слова или части речи: «he is very interest», «she decide to called», «more better».
- WORD_CHOICE — слово не подходит по значению или пропущено нужное: «he said me», «I am agree», «make a photo».
- MECHANICS — только техника письма: «i» строчной, предложение с маленькой буквы, нет точки между предложениями, слипшиеся предложения, нет пробела после знака.

Что ошибкой не считается:
- Имена людей, мест, названия книг и серий в любом написании, в том числе на слух («Dombledore»).
- Простой язык, короткие предложения, повторы, разговорные сокращения (don't, gonna), британские и американские варианты.
- Стиль: фраза правильная, но ты написал бы иначе. Если сомневаешься, ошибка ли это, не включай.
- Русские слова и цифры внутри текста.

Цитата: 2–6 слов подряд ровно как в тексте, так, чтобы ошибка была внутри. Для MECHANICS — слова вокруг места ошибки. fix — та же цитата в исправленном виде.

Если ошибок нет, верни пустой массив. Не добавляй ошибки ради количества и не пропускай их из вежливости: текст с двадцатью ошибками должен дать около двадцати записей.

tense — время, в котором студент пересказывает события: PAST (в основном прошедшее), PRESENT (в основном настоящее), MIXED (вперемешку или событий нет).

word_levels — для каждого слова из unknown_words верни его уровень CEFR (A1–C2) в том значении, в котором оно стоит в тексте. Если это имя, опечатка или не английское слово, верни cefr: null. Других слов не добавляй. Если unknown_words пуст, верни пустой массив.

Вызови инструмент ${REPORT_ERRORS_TOOL_NAME} ровно один раз.`;
