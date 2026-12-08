import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';
import { ErrorCode, ErrorLevel, ServiceCode } from '../../common/codes';
import { AppError } from '../../common/errors';
import { ClassSample } from './class-sample.entity';
import { ReportMetrics } from './flag.enums';

/** `date` columns come back as strings, but a driver may hand a Date: always `YYYY-MM-DD`. */
function day(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function normalized(sample: ClassSample): ClassSample {
  sample.writtenOn = day(sample.writtenOn);
  return sample;
}

/**
 * Class samples (ТЗ v3 §3.7): storage only. The measuring and the comparison live in
 * `PossibleAiService`, which reads the newest sample of a student here.
 */
@Injectable()
export class ClassSamplesService {
  constructor(
    @InjectRepository(ClassSample)
    private readonly repo: Repository<ClassSample>,
  ) {}

  async add(input: {
    studentId: string;
    text: string;
    writtenOn: string;
    note: string | null;
    addedBy: number;
  }): Promise<ClassSample> {
    return normalized(
      await this.repo.save(this.repo.create({ ...input, metrics: null, removedAt: null })),
    );
  }

  /** The student's samples, the newest first (by the day written, then by the day added). */
  async listFor(studentId: string): Promise<ClassSample[]> {
    const rows = await this.repo.find({
      where: { studentId, removedAt: IsNull() },
      order: { writtenOn: 'DESC', createdAt: 'DESC' },
    });
    return rows.map(normalized);
  }

  /**
   * The sample reports are compared with: the newest measured one ("последний главный"). A
   * sample that was too short to measure does not hide an earlier good one.
   */
  async latestFor(studentId: string): Promise<ClassSample | null> {
    return (await this.listFor(studentId)).find((s) => s.metrics !== null) ?? null;
  }

  /** The newest measured sample of each student that has one — for lists, one query. */
  async latestByStudent(studentIds: readonly string[]): Promise<Map<string, ClassSample>> {
    const out = new Map<string, ClassSample>();
    if (studentIds.length === 0) return out;
    const rows = await this.repo.find({
      where: { studentId: In([...studentIds]), removedAt: IsNull(), metrics: Not(IsNull()) },
      order: { writtenOn: 'DESC', createdAt: 'DESC' },
    });
    for (const row of rows) if (!out.has(row.studentId)) out.set(row.studentId, normalized(row));
    return out;
  }

  async getById(id: string): Promise<ClassSample> {
    const row = await this.repo.findOne({ where: { id, removedAt: IsNull() } });
    if (!row) {
      throw new AppError({
        level: ErrorLevel.LOW_BUSINESS,
        service: ServiceCode.FLAGS,
        error: ErrorCode.NOT_FOUND,
        meta: { id },
      });
    }
    return normalized(row);
  }

  async setMetrics(id: string, metrics: ReportMetrics | null): Promise<void> {
    await this.repo.update({ id }, { metrics });
  }

  /** Taken back: the row stays, the sample is no longer used. */
  async remove(id: string): Promise<void> {
    await this.repo.update({ id }, { removedAt: new Date() });
  }
}
