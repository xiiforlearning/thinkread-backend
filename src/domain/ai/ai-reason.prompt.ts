import type Anthropic from '@anthropic-ai/sdk';

export const AI_REASON_TOOL_NAME = 'ai_reason';

export interface AiReason {
  text: string;
}

export const AI_REASON_TOOL: Anthropic.Tool = {
  name: AI_REASON_TOOL_NAME,
  description: 'Причина карточки Possible AI одним предложением для учителя.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'Одно предложение по-русски, до 200 знаков' },
    },
    required: ['text'],
    additionalProperties: false,
  },
};

/** Stable — cached. */
export const AI_REASON_SYSTEM_PROMPT = `Ты пишешь для учителя английского одну фразу: чем новый отчёт студента отличается от того, как он пишет обычно. На входе JSON с уже посчитанными признаками: groups (какие группы сработали: A — ошибки, B — стиль, C — лексика), errors (now — ошибок на 100 слов сейчас, usual — обычно, typicalGone — его типичные ошибки, которых сейчас нет), aboveLevel (слова выше его уровня, новые для него), style (маркеры стиля).

Если в JSON есть clean: true, карточку дал один признак — текст почти без ошибок при том, что обычно у студента (или у его уровня) ошибок заметно больше; скажи именно это и не называй признаков, которых в сработавших группах нет.

Ты ничего не решаешь и не оцениваешь: признаки посчитала программа. Твоя задача — назвать их по-человечески.

Правила:
- Одно предложение по-русски, до 200 знаков, без вступлений и без имени студента.
- Говори только о признаках из сработавших групп. Ничего не добавляй от себя и не противоречь цифрам.
- Не обвиняй: не пиши «списал», «использовал ИИ», «сгенерировано». Пиши, чем текст отличается: «заметно чище», «ровнее», «взрослее».
- Цифры и английские слова не перечисляй: они показаны рядом в карточке.
- Маркеры стиля называй так: TENSE — «безошибочное настоящее время вместо обычного прошедшего», BOOKISH — «книжные связки», NO_COLLOQUIAL — «исчезла разговорность», PUNCT — «непривычная пунктуация», STRUCTURE — «вывод с моралью в конце», LONG_SENTENCES — «длинные ровные предложения».

Пример: «Текст заметно чище, чем он пишет обычно: ошибок почти нет, много слов выше его уровня, исчезла разговорность.»

Вызови инструмент ${AI_REASON_TOOL_NAME} ровно один раз.`;

const MARKER_TEXT: Record<string, string> = {
  TENSE: 'безошибочное настоящее время вместо обычного прошедшего',
  BOOKISH: 'книжные связки',
  NO_COLLOQUIAL: 'исчезла разговорность',
  PUNCT: 'непривычная пунктуация',
  STRUCTURE: 'вывод с моралью в конце',
  LONG_SENTENCES: 'длинные ровные предложения',
};

/** The same sentence by code — the fake adapter's answer and the fallback when the model fails. */
/** The card of a student whose own reports have always been clean (`clean-profile`). */
export const CLEAN_PROFILE_REASON =
  'Текст почти без ошибок, и так во всех его отчётах. Проверьте один раз в классе: если он пишет так сам, отметьте ложную тревогу, и проверка для него отключится.';

/** The card of the strong signal of §3.7: errors in the class sample, none in the report. */
export function sampleReason(sampleErrors: number, groups: number): string {
  const rate = String(Math.round(sampleErrors * 10) / 10).replace('.', ',');
  const more = groups >= 2 ? ' Отличаются также стиль или лексика.' : '';
  return `В классе пишет с ошибками (${rate} на 100 слов), а в этом отчёте их почти нет.${more}`;
}

export function reasonByRule(facts: {
  groups: string[];
  /** The card was made by a very clean report alone. */
  clean?: boolean;
  errors: { now: number; usual: number; typicalGone: string[] };
  aboveLevel: string[];
  style: Array<{ id: string }>;
}): string {
  if (facts.clean) {
    const gone = facts.errors.typicalGone.length > 0 ? ', пропали его типичные ошибки' : '';
    return `Текст почти без ошибок, хотя обычно ошибок заметно больше${gone}.`;
  }
  const parts: string[] = [];
  if (facts.groups.includes('A')) {
    parts.push(facts.errors.now < 1 ? 'ошибок почти нет' : 'ошибок намного меньше обычного');
    if (facts.errors.typicalGone.length > 0) parts.push('пропали его типичные ошибки');
  }
  if (facts.groups.includes('C')) parts.push('много слов выше его уровня');
  if (facts.groups.includes('B')) {
    for (const m of facts.style.slice(0, 2)) if (MARKER_TEXT[m.id]) parts.push(MARKER_TEXT[m.id]);
  }
  return `Текст заметно отличается от того, как он пишет обычно: ${parts.join(', ')}.`;
}
