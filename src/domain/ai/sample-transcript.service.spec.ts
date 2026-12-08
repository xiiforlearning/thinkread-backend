import type Anthropic from '@anthropic-ai/sdk';
import { AppError } from '../../common/errors';
import { LlmPort, LlmRequest } from './llm.port';
import { SAMPLE_TRANSCRIPT_TOOL_NAME } from './sample-transcript.prompt';
import { SampleTranscriptService } from './sample-transcript.service';
import { skillByName } from './skills';

function make(
  text: string,
  aiMode = 'anthropic',
): { svc: SampleTranscriptService; requests: LlmRequest[]; record: jest.Mock } {
  const requests: LlmRequest[] = [];
  const llm: LlmPort = {
    complete: async (request) => {
      requests.push(request);
      return {
        content: [
          { type: 'tool_use', id: 't1', name: SAMPLE_TRANSCRIPT_TOOL_NAME, input: { text } },
        ],
        usage: { input_tokens: 900, output_tokens: 80 },
      } as unknown as Anthropic.Message;
    },
  };
  const record = jest.fn().mockResolvedValue(undefined);
  const svc = new SampleTranscriptService(
    llm,
    { record } as never,
    { aiMode, aiModelTranscribe: 'claude-haiku-4-5' } as never,
  );
  return { svc, requests, record };
}

describe('SampleTranscriptService (ТЗ v3 §3.7, a photo of the sheet)', () => {
  it('sends the image with one forced tool and returns the text as read, mistakes kept', async () => {
    const written =
      'Yesterday we was read a story about boy who go to the [?] and he find old house.';
    const { svc, requests, record } = make(`  ${written}\n`);
    const out = await svc.transcribe('s1', { mediaType: 'image/jpeg', base64: 'QUJD' });
    expect(out).toEqual({ text: written, unreadable: 1 });

    const [request] = requests;
    expect(request.toolChoice).toEqual({ type: 'tool', name: SAMPLE_TRANSCRIPT_TOOL_NAME });
    const content = request.messages[0].content as Anthropic.ContentBlockParam[];
    expect(content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' },
    });
    // The prompt is about copying, not improving.
    expect(request.system[0].text).toContain('Ничего не исправляй');
    expect(record).toHaveBeenCalledWith('s1', 'AUTHENTICITY', 'claude-haiku-4-5', {
      input_tokens: 900,
      output_tokens: 80,
    });
  });

  it('a sheet with no handwriting comes back empty, not invented', async () => {
    const { svc } = make('');
    expect(await svc.transcribe('s1', { mediaType: 'image/png', base64: 'QUJD' })).toEqual({
      text: '',
      unreadable: 0,
    });
  });

  it('refuses in the CLI mode: that adapter passes text only and would make the sheet up', async () => {
    const { svc, requests } = make('anything', 'claude-cli');
    await expect(
      svc.transcribe('s1', { mediaType: 'image/jpeg', base64: 'QUJD' }),
    ).rejects.toBeInstanceOf(AppError);
    expect(requests).toHaveLength(0);
  });

  it('is a registered skill with a simulator for the fake adapter', () => {
    const skill = skillByName('sample_transcript');
    expect(skill?.tool.name).toBe(SAMPLE_TRANSCRIPT_TOOL_NAME);
    expect(String(skill?.simulate('').text)).toContain('[?]');
  });
});
