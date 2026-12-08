import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { ErrorCode, ErrorLevel, ServiceCode } from '../../common/codes';
import { AppError } from '../../common/errors';
import { Presentation } from './presentation.entity';

/** What the No report table shows about one student's presentations. */
export interface PresentationSummary {
  /** The presentation that is assigned and not given yet. */
  open: { id: string; assignedOn: string | null } | null;
  /** The last one given. */
  lastDone: { id: string; doneOn: string } | null;
  doneCount: number;
}

const EMPTY: PresentationSummary = { open: null, lastDone: null, doneCount: 0 };

/** `date` columns come back as strings, but a driver may hand a Date: always `YYYY-MM-DD`. */
function day(value: string | Date | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

/**
 * Presentations for missed norms (ТЗ v3 §4): "assigned" and "done" marks with dates. One open
 * presentation per student at a time — assigning again moves its date, "done" closes it.
 */
@Injectable()
export class PresentationsService {
  constructor(
    @InjectRepository(Presentation)
    private readonly repo: Repository<Presentation>,
  ) {}

  private openOf(studentId: string): Promise<Presentation | null> {
    return this.repo.findOne({
      where: { studentId, doneOn: IsNull() },
      order: { createdAt: 'DESC' },
    });
  }

  /** "Presentation assigned" on `on` (local day); an open one just gets the new date. */
  async assign(
    studentId: string,
    on: string,
    weekStart: string | null,
    markedBy: number,
  ): Promise<Presentation> {
    const open = await this.openOf(studentId);
    if (open) {
      open.assignedOn = on;
      open.weekStart = weekStart ?? open.weekStart;
      open.markedBy = markedBy;
      return this.repo.save(open);
    }
    return this.repo.save(
      this.repo.create({ studentId, weekStart, assignedOn: on, doneOn: null, markedBy }),
    );
  }

  /** "Presentation done" on `on`: closes the open one, or records one that was never assigned. */
  async done(
    studentId: string,
    on: string,
    weekStart: string | null,
    markedBy: number,
  ): Promise<Presentation> {
    const open = await this.openOf(studentId);
    if (open) {
      open.doneOn = on;
      open.markedBy = markedBy;
      return this.repo.save(open);
    }
    return this.repo.save(
      this.repo.create({ studentId, weekStart, assignedOn: null, doneOn: on, markedBy }),
    );
  }

  async getById(id: string): Promise<Presentation> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) {
      throw new AppError({
        level: ErrorLevel.LOW_BUSINESS,
        service: ServiceCode.FLAGS,
        error: ErrorCode.NOT_FOUND,
        meta: { id },
      });
    }
    return row;
  }

  /** A mark made by mistake is taken back (a bookkeeping row, not a student's data). */
  async remove(id: string): Promise<void> {
    await this.repo.delete({ id });
  }

  /** One query for the whole table. Students without presentations get the empty summary. */
  async summaryFor(studentIds: string[]): Promise<Map<string, PresentationSummary>> {
    const out = new Map<string, PresentationSummary>();
    if (studentIds.length === 0) return out;
    const rows = await this.repo.find({
      where: { studentId: In(studentIds) },
      order: { createdAt: 'ASC' },
    });
    for (const row of rows) {
      const cur = out.get(row.studentId) ?? { ...EMPTY };
      const doneOn = day(row.doneOn);
      if (doneOn === null) cur.open = { id: row.id, assignedOn: day(row.assignedOn) };
      else {
        cur.doneCount += 1;
        if (!cur.lastDone || doneOn >= cur.lastDone.doneOn) cur.lastDone = { id: row.id, doneOn };
      }
      out.set(row.studentId, cur);
    }
    return out;
  }

  static empty(): PresentationSummary {
    return { ...EMPTY };
  }
}
