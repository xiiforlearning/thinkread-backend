import type Anthropic from '@anthropic-ai/sdk';

export const SAMPLE_TRANSCRIPT_TOOL_NAME = 'sample_transcript';

/** What the model returns for a photo of a class sample. */
export interface SampleTranscript {
  text: string;
}

/** The mark for a word that could not be read; the teacher fills it in before saving. */
export const UNREADABLE_MARK = '[?]';

export const SAMPLE_TRANSCRIPT_TOOL: Anthropic.Tool = {
  name: SAMPLE_TRANSCRIPT_TOOL_NAME,
  description: 'Дословная расшифровка рукописного текста студента с фотографии листа.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      text: {
        type: 'string',
        description:
          'Текст студента буква в букву, со всеми его ошибками; нечитаемое слово — [?]. Пустая строка, если на фото нет рукописного английского текста.',
      },
    },
    required: ['text'],
    additionalProperties: false,
  },
};

/** Stable — cached. */
export const SAMPLE_TRANSCRIPT_SYSTEM_PROMPT = `Ты расшифровываешь фотографию листа, на котором студент от руки написал текст на английском на уроке. Этот текст — образец того, как студент пишет сам: по нему считают его ошибки. Поэтому главное требование — дословность.

Правила:
- Переписывай буква в букву то, что написано. Каждую ошибку оставляй как есть: орфографию, пропущенные и лишние артикли, неверные формы глаголов, порядок слов, пропущенные буквы. Ничего не исправляй, не дописывай и не улучшай, даже если ошибка очевидна.
- Заглавные и строчные буквы, точки и запятые передавай так, как они стоят на листе. Не расставляй пунктуацию за студента.
- Слово, которое не удаётся уверенно прочитать, заменяй на ${UNREADABLE_MARK}. Не угадывай по смыслу: угаданное слово почти всегда оказывается правильнее написанного.
- Зачёркнутое пропускай. Если студент надписал исправление сверху, бери его исправленный вариант.
- Пометки учителя (подчёркивания, исправления другим цветом, оценку), имя, дату, номер задания и текст самого задания не переписывай — только текст студента.
- Переносы строк листа не сохраняй: пиши сплошным текстом, абзацы студента разделяй пустой строкой.
- Если на фото нет рукописного английского текста, верни пустую строку.

Вызови инструмент ${SAMPLE_TRANSCRIPT_TOOL_NAME} ровно один раз.`;

/** The user turn next to the image: the instruction is in the system prompt. */
export const SAMPLE_TRANSCRIPT_REQUEST = 'Расшифруй текст студента с этого листа дословно.';
