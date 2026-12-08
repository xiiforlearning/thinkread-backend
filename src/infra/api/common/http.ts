import {
  ArgumentsHost,
  BadRequestException,
  CallHandler,
  Catch,
  ExceptionFilter,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { STATUS_CODES } from 'node:http';
import { Observable, map } from 'rxjs';
import { ErrorCode } from '../../../common/codes';
import { AppError } from '../../../common/errors';

const STATUS_BY_ERROR: Partial<Record<string, HttpStatus>> = {
  [ErrorCode.VALIDATION]: HttpStatus.BAD_REQUEST,
  [ErrorCode.BAD_REQUEST]: HttpStatus.BAD_REQUEST,
  [ErrorCode.NAME_INVALID]: HttpStatus.BAD_REQUEST,
  [ErrorCode.NOT_FOUND]: HttpStatus.NOT_FOUND,
  [ErrorCode.UNAUTHORIZED]: HttpStatus.UNAUTHORIZED,
  [ErrorCode.INVALID_TOKEN]: HttpStatus.UNAUTHORIZED,
  [ErrorCode.INIT_DATA_INVALID]: HttpStatus.UNAUTHORIZED,
  [ErrorCode.INIT_DATA_EXPIRED]: HttpStatus.UNAUTHORIZED,
  [ErrorCode.FORBIDDEN]: HttpStatus.FORBIDDEN,
  [ErrorCode.NOT_A_GROUP_MEMBER]: HttpStatus.FORBIDDEN,
  [ErrorCode.STUDENT_ARCHIVED]: HttpStatus.FORBIDDEN,
  [ErrorCode.DAILY_LIMIT_REACHED]: HttpStatus.CONFLICT,
  [ErrorCode.WORDS_REQUIRED]: HttpStatus.CONFLICT,
  [ErrorCode.REPORT_TOO_LONG]: HttpStatus.UNPROCESSABLE_ENTITY,
  [ErrorCode.INVALID_STATE]: HttpStatus.CONFLICT,
  [ErrorCode.ALREADY_EXISTS]: HttpStatus.CONFLICT,
  [ErrorCode.IMPORT_EXPIRED]: HttpStatus.GONE,
  [ErrorCode.TOO_MANY_REQUESTS]: HttpStatus.TOO_MANY_REQUESTS,
  [ErrorCode.BOT_BLOCKED_BY_USER]: HttpStatus.CONFLICT,
  [ErrorCode.AI_UNAVAILABLE]: HttpStatus.SERVICE_UNAVAILABLE,
  [ErrorCode.AI_RATE_LIMITED]: HttpStatus.SERVICE_UNAVAILABLE,
};

/**
 * A 4xx raised below Nest — by the body parser, for one: "request entity too large" is an
 * `http-errors` error, not an `HttpException`. Such an error says the status twice
 * (`status === statusCode`) and marks it as meant for the client (`expose`). Any other error
 * that happens to carry a `status` — a failed call of an SDK, say — is ours: a 500.
 */
export function clientErrorStatus(exception: unknown): number | undefined {
  if (!exception || typeof exception !== 'object') return undefined;
  const { status, statusCode, expose } = exception as Record<string, unknown>;
  if (expose !== true || typeof status !== 'number' || status !== statusCode) return undefined;
  return Number.isInteger(status) && status >= 400 && status < 500 ? status : undefined;
}

/** `{ error: { code, message, details? } }` for every failure; codes are `{level}{service}{error}`. */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('API');

  catch(exception: unknown, host: ArgumentsHost): void {
    // Global filters also wrap the bot's handlers (nestjs-telegraf); leave those to telegraf.
    if (host.getType() !== 'http') throw exception;
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Request | undefined>();
    if (exception instanceof AppError) {
      const status =
        STATUS_BY_ERROR[exception.error] ??
        (exception.level <= 3 ? HttpStatus.BAD_REQUEST : HttpStatus.INTERNAL_SERVER_ERROR);
      if (status >= 500) this.logger.error(`${exception.code}: ${exception.message}`);
      res.status(status).json({
        error: { code: exception.code, message: exception.message, details: exception.meta },
      });
      return;
    }
    if (exception instanceof BadRequestException && !req?.route) {
      // No route was reached: the body is not JSON or the URL cannot be decoded (Nest turns the
      // parser's SyntaxError into this exception). The parser's message quotes the body it
      // could not read — a piece of a student's text — so it is not repeated.
      res
        .status(HttpStatus.BAD_REQUEST)
        .json({ error: { code: 'HTTP400', message: 'Malformed request' } });
      return;
    }
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      const details =
        typeof body === 'object' ? (body as Record<string, unknown>) : { message: body };
      res.status(exception.getStatus()).json({
        error: { code: `HTTP${exception.getStatus()}`, message: exception.message, details },
      });
      return;
    }
    const status = clientErrorStatus(exception);
    if (status) {
      // Only the status is taken: the parser keeps the raw body on its error.
      res.status(status).json({
        error: { code: `HTTP${status}`, message: STATUS_CODES[status] ?? 'Request refused' },
      });
      return;
    }
    this.logger.error(`unhandled: ${(exception as Error)?.stack ?? exception}`);
    res
      .status(HttpStatus.INTERNAL_SERVER_ERROR)
      .json({ error: { code: 'HTTP500', message: 'Internal error' } });
  }
}

/** Every success is `{ data }` (lists add `meta.nextCursor` themselves). */
@Injectable()
export class DataEnvelopeInterceptor implements NestInterceptor {
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    // Global interceptors also wrap the bot's handlers, and nestjs-telegraf replies with any
    // truthy return value — an envelope there turns into a "[object Object]" message.
    if (ctx.getType() !== 'http') return next.handle();
    return next.handle().pipe(
      map((value: unknown) => {
        if (value && typeof value === 'object' && 'data' in value && 'meta' in value) return value;
        return { data: value ?? null };
      }),
    );
  }
}
