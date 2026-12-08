import { ArgumentMetadata, Injectable, PipeTransform } from '@nestjs/common';
import { dbSafeDeep } from '../../../common/db-text';

/**
 * Global, registered in `main.ts` before the `ValidationPipe`: every body, query and route
 * parameter of the API goes through `dbSafeDeep` before it is validated. A NUL byte or half
 * an emoji in a report, a word or a name is valid JSON, but Postgres refuses it and the
 * request used to answer 500. One place for all the routes — a DTO needs nothing of its own.
 * Custom decorators (`@CurrentStudent()` and the like) hand over the app's own objects and
 * are left alone.
 */
@Injectable()
export class DbSafeTextPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    return metadata.type === 'custom' ? value : dbSafeDeep(value);
  }
}
