import type Anthropic from '@anthropic-ai/sdk';
import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, ErrorLevel, ServiceCode } from '../../common/codes';
import { AppError } from '../../common/errors';
import { AppConfigService } from '../../config/config.service';
import { AiPurpose } from '../ai-log/ai-usage.entity';
import { LLM_PORT, LlmPort } from './llm.port';
import {
  SAMPLE_TRANSCRIPT_REQUEST,
  SAMPLE_TRANSCRIPT_SYSTEM_PROMPT,
  SAMPLE_TRANSCRIPT_TOOL,
  SAMPLE_TRANSCRIPT_TOOL_NAME,
  UNREADABLE_MARK,
} from './sample-transcript.prompt';
import { UsageService } from './usage.service';

export const SAMPLE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type SampleImageType = (typeof SAMPLE_IMAGE_TYPES)[number];

export interface SampleTranscriptResult {
  /** The student's text as read from the sheet; the teacher checks it before saving. */
  text: string;
  /** How many words could not be read (`[?]` in the text). */
  unreadable: number;
}

/**
 * ТЗ v3 §3.7, version 2 — a photo of the sheet instead of retyping it: one forced-tool call
 * (`sample_transcript`) reads the handwriting word for word, mistakes included. Nothing is
 * stored here: the text goes back to the teacher, who checks it against the sheet and saves
 * it as a class sample. The image itself is never kept.
 */
@Injectable()
export class SampleTranscriptService {
  constructor(
    @Inject(LLM_PORT) private readonly llm: LlmPort,
    private readonly usage: UsageService,
    private readonly config: AppConfigService,
  ) {}

  async transcribe(
    studentId: string,
    image: { mediaType: SampleImageType; base64: string },
  ): Promise<SampleTranscriptResult> {
    // The local CLI adapter passes text only: it would "read" a sheet it never saw.
    if (this.config.aiMode === 'claude-cli') {
      throw new AppError({
        level: ErrorLevel.LOW_BUSINESS,
        service: ServiceCode.AI,
        error: ErrorCode.VALIDATION,
        message: 'Reading a photo is not available with AI_MODE=claude-cli',
      });
    }
    const model = this.config.aiModelTranscribe;
    const response = await this.llm.complete({
      model,
      maxTokens: 2000,
      system: [
        {
          type: 'text',
          text: SAMPLE_TRANSCRIPT_SYSTEM_PROMPT,
          cache_control: { type: 'ephemeral' },
        },
      ],
      tools: [SAMPLE_TRANSCRIPT_TOOL],
      toolChoice: { type: 'tool', name: SAMPLE_TRANSCRIPT_TOOL_NAME },
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: image.mediaType, data: image.base64 },
            },
            { type: 'text', text: SAMPLE_TRANSCRIPT_REQUEST },
          ],
        },
      ],
    });
    await this.usage.record(studentId, AiPurpose.AUTHENTICITY, model, response.usage);
    const call = response.content.find(
      (b): b is Anthropic.ToolUseBlock =>
        b.type === 'tool_use' && b.name === SAMPLE_TRANSCRIPT_TOOL_NAME,
    );
    const text = String((call?.input as { text?: unknown } | undefined)?.text ?? '').trim();
    return { text, unreadable: text.split(UNREADABLE_MARK).length - 1 };
  }
}
