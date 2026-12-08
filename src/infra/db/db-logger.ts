import { AdvancedConsoleLogger, type QueryRunner } from 'typeorm';

/** What a query parameter is, never what it holds: `string(152)`, `number`, `null`. */
export function describeParam(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') return `string(${value.length})`;
  if (Buffer.isBuffer(value)) return `bytes(${value.length})`;
  if (Array.isArray(value)) return `array(${value.length})`;
  if (value instanceof Date) return 'date';
  return typeof value;
}

function describeParams(parameters?: unknown[]): string[] | undefined {
  return parameters?.map(describeParam);
}

/**
 * TypeORM's console logger without the values. The stock logger prints a failed (or slow)
 * query with its parameters, and for an INSERT into `reports` or an UPDATE of
 * `students.dialog_state` the parameter is the student's text — personal data that must not
 * reach the log (CLAUDE.md). The statement and the database's error stay; of the parameters
 * only the types and lengths are printed.
 */
export class DbLogger extends AdvancedConsoleLogger {
  logQuery(query: string, parameters?: unknown[], queryRunner?: QueryRunner): void {
    super.logQuery(query, describeParams(parameters), queryRunner);
  }

  logQueryError(
    error: string | Error,
    query: string,
    parameters?: unknown[],
    queryRunner?: QueryRunner,
  ): void {
    super.logQueryError(String(error), query, describeParams(parameters), queryRunner);
  }

  logQuerySlow(
    time: number,
    query: string,
    parameters?: unknown[],
    queryRunner?: QueryRunner,
  ): void {
    super.logQuerySlow(time, query, describeParams(parameters), queryRunner);
  }
}
