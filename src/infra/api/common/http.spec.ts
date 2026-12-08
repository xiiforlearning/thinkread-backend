import 'reflect-metadata';
import {
  Body,
  Controller,
  Get,
  type INestApplication,
  Logger,
  Param,
  Post,
  Query,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { IsString, MinLength } from 'class-validator';
import type { AddressInfo } from 'node:net';
import { ApiExceptionFilter, DataEnvelopeInterceptor, clientErrorStatus } from './http';
import { DbSafeTextPipe } from './pipes';

class TextDto {
  @IsString() @MinLength(3) text!: string;
}

@Controller('probe')
class ProbeController {
  @Post()
  echo(@Body() dto: TextDto): { text: string } {
    return { text: dto.text };
  }

  /** What a failed SDK call looks like: a `status`, but not an error of our HTTP layer. */
  @Post('sdk')
  sdk(): never {
    throw Object.assign(new Error('401 invalid x-api-key'), { status: 401 });
  }

  @Get(':id')
  get(@Param('id') id: string, @Query('q') q?: string): { id: string; q: string | null } {
    return { id, q: q ?? null };
  }
}

/** The app as `main.ts` builds it — Nest's own body parser, the global pipes, the filter. */
describe('API envelope on a real HTTP server', () => {
  let app: INestApplication;
  let url: string;
  let logged: jest.SpyInstance;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ProbeController],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(
      new DbSafeTextPipe(),
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    app.useGlobalFilters(new ApiExceptionFilter());
    app.useGlobalInterceptors(new DataEnvelopeInterceptor());
    await app.listen(0, '127.0.0.1');
    const { port } = (app.getHttpServer() as { address(): AddressInfo }).address();
    url = `http://127.0.0.1:${port}`;
  });
  afterAll(() => app.close());

  beforeEach(() => {
    logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => logged.mockRestore());

  const post = async (
    path: string,
    body: string,
  ): Promise<{ status: number; raw: string; json: unknown }> => {
    const res = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    const raw = await res.text();
    return { status: res.status, raw, json: JSON.parse(raw) as unknown };
  };

  it('answers 413 to a body over the limit', async () => {
    const res = await post('/probe', JSON.stringify({ text: 'x'.repeat(200_000) }));
    expect(res.status).toBe(413);
    expect(res.json).toEqual({ error: { code: 'HTTP413', message: 'Payload Too Large' } });
    expect(logged).not.toHaveBeenCalled();
  });

  it('answers 400 to malformed JSON and repeats nothing of the body', async () => {
    for (const body of [
      'My private retelling',
      '{"text":"My private retelling" oops}',
      '{"text":"My private retelling',
    ]) {
      const res = await post('/probe', body);
      expect(res.status).toBe(400);
      expect(res.json).toEqual({ error: { code: 'HTTP400', message: 'Malformed request' } });
      expect(res.raw).not.toContain('private');
    }
    expect(logged).not.toHaveBeenCalled();
  });

  it('keeps the details of a validation error', async () => {
    const res = await post('/probe', JSON.stringify({ text: 'ab' }));
    expect(res.status).toBe(400);
    expect(res.json).toMatchObject({
      error: {
        code: 'HTTP400',
        details: { message: ['text must be longer than or equal to 3 characters'] },
      },
    });
  });

  it('saves a text with a NUL byte or half an emoji without them', async () => {
    const res = await post('/probe', '{"text":"a boy who lived\\u0000 under the stairs \\ud83d"}');
    expect(res.status).toBe(201);
    expect(res.json).toEqual({ data: { text: 'a boy who lived under the stairs �' } });
  });

  it('validates the cleaned text, not the raw one', async () => {
    const res = await post('/probe', '{"text":"ab\\u0000\\u0000"}');
    expect(res.status).toBe(400);
  });

  it('cleans route and query parameters as well', async () => {
    const res = await fetch(`${url}/probe/ab%00c?q=x%00y`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { id: 'abc', q: 'xy' } });
  });

  it('does not pass the status of a foreign error to the client', async () => {
    const res = await post('/probe/sdk', '{}');
    expect(res.status).toBe(500);
    expect(res.json).toEqual({ error: { code: 'HTTP500', message: 'Internal error' } });
    expect(logged).toHaveBeenCalledTimes(1);
  });
});

describe('clientErrorStatus', () => {
  const httpError = (status: number, expose = status < 500): object =>
    Object.assign(new Error('request entity too large'), {
      status,
      statusCode: status,
      expose,
      type: 'entity.too.large',
    });

  it('takes a 4xx of the HTTP layer', () => {
    expect(clientErrorStatus(httpError(413))).toBe(413);
    expect(clientErrorStatus(httpError(415))).toBe(415);
    expect(clientErrorStatus(httpError(400))).toBe(400);
  });

  it('leaves everything else a 500', () => {
    expect(clientErrorStatus(httpError(500))).toBeUndefined();
    expect(clientErrorStatus(httpError(503, true))).toBeUndefined();
    expect(clientErrorStatus(httpError(413, false))).toBeUndefined();
    expect(clientErrorStatus(Object.assign(new Error('sdk'), { status: 429 }))).toBeUndefined();
    expect(
      clientErrorStatus(Object.assign(new Error('odd'), { status: 404, statusCode: 500 })),
    ).toBeUndefined();
    expect(clientErrorStatus(new Error('boom'))).toBeUndefined();
    expect(clientErrorStatus('boom')).toBeUndefined();
    expect(clientErrorStatus(null)).toBeUndefined();
  });
});
