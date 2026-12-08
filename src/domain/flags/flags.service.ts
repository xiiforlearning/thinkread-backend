import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository, SelectQueryBuilder } from 'typeorm';
import { ErrorCode, ErrorLevel, ServiceCode } from '../../common/codes';
import { AppError } from '../../common/errors';
import { globalConfig } from '../../config/global.config';
import { weekBounds, weekStart } from '../norms/week';
import { Flag } from './flag.entity';
import { FlagClaim, FlagDetails, FlagKind, FlagStatus, SpotCheckVerdict } from './flag.enums';
import { SpotCheck } from './spot-check.entity';

export interface RaiseFlagInput {
  studentId: string;
  reportId: string | null;
  kind: FlagKind;
  reason: string;
  /** Cited statements behind this kind (verified quotes). */
  claims?: FlagClaim[];
  /** Report-level numbers; merged into the card's details, later values win. */
  details?: Omit<FlagDetails, 'reasons' | 'claims'>;
}

/** Which cards a query sees: the kinds in use (default), the switched-off ones, or both. */
export type FlagVisibility = 'active' | 'disabled' | 'all';

/** Kinds the product uses now (`flags.activeKinds`, ТЗ v3 §2). */
export function activeFlagKinds(): FlagKind[] {
  const known = new Set<string>(Object.values(FlagKind));
  return globalConfig.flags.activeKinds.filter((k) => known.has(k)) as FlagKind[];
}

export function isActiveKind(kind: FlagKind): boolean {
  return activeFlagKinds().includes(kind);
}

/** Signals of a flag: `kinds` when filled, else the legacy single `kind`. */
export function kindsOf(flag: Pick<Flag, 'kind' | 'kinds'>): FlagKind[] {
  return flag.kinds && flag.kinds.length > 0 ? flag.kinds : [flag.kind];
}

/** Per-kind reasons: from details, else the legacy single reason under the single kind. */
export function reasonsOf(
  flag: Pick<Flag, 'kind' | 'reason' | 'details'>,
): Partial<Record<FlagKind, string>> {
  const stored = flag.details?.reasons;
  return stored && Object.keys(stored).length > 0 ? stored : { [flag.kind]: flag.reason };
}

/**
 * Quiet flags for the teacher and spot checks. Nothing here ever reaches the
 * student: no message, no status change, no reduced norm.
 */
@Injectable()
export class FlagsService {
  constructor(
    @InjectRepository(Flag)
    private readonly flags: Repository<Flag>,
    @InjectRepository(SpotCheck)
    private readonly spotChecks: Repository<SpotCheck>,
  ) {}

  /**
   * One card per report: a second signal on a report with an open (NEW) flag joins that flag as
   * another kind with its own reason, instead of a second card with the same text. Flags not
   * tied to a report (NORM_MISSED_WEEK) stay idempotent per (student, kind).
   */
  async raise(input: RaiseFlagInput): Promise<Flag | null> {
    const { studentId, reportId, kind, reason, claims, details } = input;
    // A switched-off kind raises nothing (ТЗ v3 §2); the callers stay as they are.
    if (!isActiveKind(kind)) return null;
    const existing = await this.flags.findOne({
      // The Possible AI card is always its own card: another signal never joins it.
      where: reportId
        ? { studentId, reportId, status: FlagStatus.NEW, kind: Not(FlagKind.POSSIBLE_AI) }
        : { studentId, reportId: IsNull(), kind, status: FlagStatus.NEW },
    });
    if (existing) {
      const kinds = kindsOf(existing);
      if (kinds.includes(kind)) return existing;
      existing.kinds = [...kinds, kind];
      existing.details = {
        ...existing.details,
        ...details,
        reasons: { ...reasonsOf(existing), [kind]: reason },
        claims: claims
          ? { ...(existing.details?.claims ?? {}), [kind]: claims }
          : existing.details?.claims,
      };
      existing.reason = Object.values(existing.details.reasons ?? {}).join('\n');
      return this.flags.save(existing);
    }
    return this.flags.save(
      this.flags.create({
        studentId,
        reportId,
        kind,
        kinds: [kind],
        reason,
        details: {
          ...details,
          reasons: { [kind]: reason },
          ...(claims ? { claims: { [kind]: claims } } : {}),
        },
        status: FlagStatus.NEW,
      }),
    );
  }

  /**
   * The Possible AI card of a report: always its own card (never merged into another kind),
   * one per report. A re-check refreshes a card nobody decided on yet and leaves a decided one.
   */
  async upsertPossibleAi(input: {
    studentId: string;
    reportId: string;
    reason: string;
    details: FlagDetails;
  }): Promise<Flag | null> {
    if (!isActiveKind(FlagKind.POSSIBLE_AI)) return null;
    const existing = await this.flags.findOne({
      where: { reportId: input.reportId, kind: FlagKind.POSSIBLE_AI },
    });
    if (existing && existing.status !== FlagStatus.NEW) return existing;
    const reasons = { [FlagKind.POSSIBLE_AI]: input.reason };
    if (existing) {
      existing.reason = input.reason;
      existing.details = { ...input.details, reasons };
      return this.flags.save(existing);
    }
    return this.flags.save(
      this.flags.create({
        studentId: input.studentId,
        reportId: input.reportId,
        kind: FlagKind.POSSIBLE_AI,
        kinds: [FlagKind.POSSIBLE_AI],
        reason: input.reason,
        details: { ...input.details, reasons },
        status: FlagStatus.NEW,
      }),
    );
  }

  /**
   * The teacher's decisions on the student's Possible AI cards — they teach the rule.
   * `confirmed`: reports left out of the profile (otherwise two or three of them make "clean"
   * the student's usual, and the flag stops firing for exactly the student it is about).
   * `cleared`: a clean card was dismissed and none confirmed — clean is how this student
   * writes, the level norm must not flag him again.
   * `raised`: every card with the day it was made, decided or not — the checks that repeat
   * by nature give one card a week, and a quick decision must not earn the teacher more.
   * `sampleCleared`: the days (`writtenOn`) of the class samples whose `sample` card was
   * dismissed and none confirmed — with that sample the signal is off.
   */
  async aiDecisions(studentId: string): Promise<{
    confirmed: Set<string>;
    cleared: boolean;
    raised: Array<{ reportId: string | null; at: Date }>;
    sampleCleared: string[];
  }> {
    const rows = await this.flags.find({ where: { studentId, kind: FlagKind.POSSIBLE_AI } });
    const confirmed = new Set(
      rows
        .filter((r) => r.status === FlagStatus.CONFIRMED)
        .map((r) => r.reportId)
        .filter((id): id is string => id !== null),
    );
    const dismissedClean = rows.some(
      (r) =>
        r.status === FlagStatus.DISMISSED &&
        ['clean', 'clean-profile'].includes(r.details?.possibleAi?.trigger ?? ''),
    );
    const sampleDay = (r: Flag): string | null =>
      r.details?.possibleAi?.trigger === 'sample'
        ? (r.details.possibleAi.sample?.writtenOn ?? null)
        : null;
    const days = (status: FlagStatus): string[] =>
      rows
        .filter((r) => r.status === status)
        .map(sampleDay)
        .filter((d): d is string => d !== null);
    const sampleConfirmed = new Set(days(FlagStatus.CONFIRMED));
    return {
      confirmed,
      cleared: dismissedClean && confirmed.size === 0,
      raised: rows.map((r) => ({ reportId: r.reportId, at: r.createdAt })),
      sampleCleared: [...new Set(days(FlagStatus.DISMISSED))].filter(
        (d) => !sampleConfirmed.has(d),
      ),
    };
  }

  /**
   * A class sample was taken back (entered for the wrong student, say): the open cards that
   * exist only because of it are closed as false alarms — they speak of a text that is gone.
   */
  async dismissSampleCards(studentId: string, writtenOn: string): Promise<number> {
    const rows = await this.flags.find({
      where: { studentId, kind: FlagKind.POSSIBLE_AI, status: FlagStatus.NEW },
    });
    const ids = rows
      .filter(
        (r) =>
          r.details?.possibleAi?.trigger === 'sample' &&
          r.details.possibleAi.sample?.writtenOn === writtenOn,
      )
      .map((r) => r.id);
    if (ids.length > 0)
      await this.flags.update(
        { id: In(ids) },
        { status: FlagStatus.DISMISSED, reviewedAt: new Date() },
      );
    return ids.length;
  }

  /** Every Possible AI card of these students, any status — one query. */
  aiCardsOf(studentIds: readonly string[]): Promise<Flag[]> {
    if (studentIds.length === 0) return Promise.resolve([]);
    return this.flags.find({
      where: { studentId: In([...studentIds]), kind: FlagKind.POSSIBLE_AI },
    });
  }

  /** The Possible AI card of a report, if there is one. */
  possibleAiOf(reportId: string): Promise<Flag | null> {
    return this.flags.findOne({ where: { reportId, kind: FlagKind.POSSIBLE_AI } });
  }

  /** Possible AI cards raised in `[from, to)`, any status — the weekly limit counts them. */
  possibleAiBetween(from: Date, to: Date): Promise<Flag[]> {
    return this.flags
      .createQueryBuilder('f')
      .where('f.kind = :kind', { kind: FlagKind.POSSIBLE_AI })
      .andWhere('f.created_at >= :from AND f.created_at < :to', { from, to })
      .getMany();
  }

  /**
   * ТЗ v3 §3.3: no more than `weeklyLimit` Possible AI cards a week for the whole school — the
   * strongest are shown, the rest are folded ("over the limit"), never hidden for good. A card
   * the teacher already decided on keeps its place; the free places go to the NEW cards by
   * weight. Returns the ids of the folded cards among `flags`.
   */
  async overLimitIds(
    flags: readonly Flag[],
    timeZone: string = globalConfig.timezone,
  ): Promise<Set<string>> {
    const own = flags.filter((f) => f.kind === FlagKind.POSSIBLE_AI);
    const out = new Set<string>();
    if (own.length === 0) return out;
    const weekOf = (f: Flag): string => weekStart(f.createdAt, timeZone);
    const weeks = [...new Set(own.map(weekOf))].sort();
    const from = weekBounds(new Date(`${weeks[0]}T12:00:00Z`), timeZone).from;
    const to = weekBounds(new Date(`${weeks[weeks.length - 1]}T12:00:00Z`), timeZone).to;
    const all = await this.possibleAiBetween(from, to);
    const limit = globalConfig.ai.possibleAi.weeklyLimit;
    const weightOf = (f: Flag): number => f.details?.possibleAi?.weight ?? 0;
    for (const week of weeks) {
      const cards = all.filter((f) => weekOf(f) === week);
      const decided = cards.filter((f) => f.status !== FlagStatus.NEW).length;
      const fresh = cards
        .filter((f) => f.status === FlagStatus.NEW)
        .sort((a, b) => weightOf(b) - weightOf(a) || a.createdAt.getTime() - b.createdAt.getTime());
      for (const f of fresh.slice(Math.max(0, limit - decided))) out.add(f.id);
    }
    return out;
  }

  /** Narrow a query to the cards of the kinds in use, the switched-off ones, or leave it. */
  private scope(qb: SelectQueryBuilder<Flag>, visibility: FlagVisibility): void {
    if (visibility === 'all') return;
    const kinds = activeFlagKinds();
    const has =
      kinds.length === 0
        ? 'FALSE'
        : '(f.kind IN (:...activeKinds) OR jsonb_exists_any(f.kinds, ARRAY[:...activeKinds]::text[]))';
    qb.andWhere(visibility === 'active' ? has : `NOT ${has}`, { activeKinds: kinds });
  }

  findNew(): Promise<Flag[]> {
    return this.flags.find({ where: { status: FlagStatus.NEW }, order: { createdAt: 'ASC' } });
  }

  findById(id: string): Promise<Flag | null> {
    return this.flags.findOne({ where: { id } });
  }

  async getById(id: string): Promise<Flag> {
    const flag = await this.findById(id);
    if (!flag) {
      throw new AppError({
        level: ErrorLevel.LOW_BUSINESS,
        service: ServiceCode.FLAGS,
        error: ErrorCode.NOT_FOUND,
        meta: { id },
      });
    }
    return flag;
  }

  /** Dashboard inbox: newest first; `studentIds` limits a teacher to their groups. */
  list(filter: {
    status?: FlagStatus;
    kind?: FlagKind;
    studentId?: string;
    studentIds?: string[] | null;
    limit?: number;
    /** Default: only the kinds in use; the old cards stay reachable as `disabled`. */
    visibility?: FlagVisibility;
  }): Promise<Flag[]> {
    if (filter.studentIds && filter.studentIds.length === 0) return Promise.resolve([]);
    const qb = this.flags.createQueryBuilder('f');
    // Asking for one kind by name is explicit: it is found whether or not the kind is in use.
    this.scope(qb, filter.visibility ?? (filter.kind ? 'all' : 'active'));
    if (filter.status) qb.andWhere('f.status = :status', { status: filter.status });
    // A kind may be the card's first signal or one of the later ones.
    if (filter.kind)
      qb.andWhere('(f.kind = :kind OR f.kinds @> :kindJson::jsonb)', {
        kind: filter.kind,
        kindJson: JSON.stringify([filter.kind]),
      });
    if (filter.studentId) qb.andWhere('f.student_id = :studentId', { studentId: filter.studentId });
    if (filter.studentIds)
      qb.andWhere('f.student_id IN (:...studentIds)', { studentIds: filter.studentIds });
    return qb
      .orderBy('f.created_at', 'DESC')
      .take(Math.min(filter.limit ?? 100, 500))
      .getMany();
  }

  /**
   * Students with a flag the teacher confirmed on a report of the given week — they are left
   * out of that week's Top 3 (customer decision 02.11.2026: only confirmed flags count, a new
   * or dismissed card never costs anything). CONFIRMED is the decision since 01.12.2026; the
   * legacy REVIEWED of older weeks keeps the meaning it had then.
   */
  async confirmedInWeek(studentIds: string[] | null, weekStart: string): Promise<Set<string>> {
    if (studentIds && studentIds.length === 0) return new Set();
    const qb = this.flags
      .createQueryBuilder('f')
      .select('DISTINCT f.student_id', 'studentId')
      .innerJoin('reports', 'r', 'r.id = f.report_id')
      .where('f.status IN (:...statuses)', {
        statuses: [FlagStatus.CONFIRMED, FlagStatus.REVIEWED],
      })
      .andWhere('r.week_start = :weekStart', { weekStart });
    if (studentIds) qb.andWhere('f.student_id IN (:...studentIds)', { studentIds });
    const rows = await qb.getRawMany<{ studentId: string }>();
    return new Set(rows.map((r) => r.studentId));
  }

  /** Flags of the kinds in use raised in `[from, to)` for the students (null = everyone), any status. */
  async countRaisedBetween(studentIds: string[] | null, from: Date, to: Date): Promise<number> {
    if (studentIds && studentIds.length === 0) return 0;
    const qb = this.flags
      .createQueryBuilder('f')
      .select('COUNT(*)', 'count')
      .where('f.created_at >= :from AND f.created_at < :to', { from, to });
    this.scope(qb, 'active');
    if (studentIds) qb.andWhere('f.student_id IN (:...studentIds)', { studentIds });
    const row = await qb.getRawOne<{ count: string }>();
    return Number(row?.count ?? 0);
  }

  /** The cards of one report (normally one), newest first. */
  byReport(reportId: string): Promise<Flag[]> {
    return this.flags.find({ where: { reportId }, order: { createdAt: 'DESC' } });
  }

  /** NEW flags per student — the badge in the student list. */
  async countNewByStudent(studentIds: string[] | null): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (studentIds && studentIds.length === 0) return out;
    const qb = this.flags
      .createQueryBuilder('f')
      .select('f.student_id', 'studentId')
      .addSelect('COUNT(*)', 'count')
      .where('f.status = :status', { status: FlagStatus.NEW })
      .groupBy('f.student_id');
    this.scope(qb, 'active');
    if (studentIds) qb.andWhere('f.student_id IN (:...studentIds)', { studentIds });
    const rows = await qb.getRawMany<{ studentId: string; count: string }>();
    for (const r of rows) out.set(r.studentId, Number(r.count));
    // Cards folded by the weekly limit wait for nobody: they are not part of the badge.
    const fresh = await this.flags.find({
      where: { kind: FlagKind.POSSIBLE_AI, status: FlagStatus.NEW },
    });
    const over = await this.overLimitIds(fresh);
    for (const f of fresh) {
      if (!over.has(f.id)) continue;
      const left = (out.get(f.studentId) ?? 0) - 1;
      if (left > 0) out.set(f.studentId, left);
      else out.delete(f.studentId);
    }
    return out;
  }

  async review(id: string, status: Exclude<FlagStatus, FlagStatus.NEW>): Promise<void> {
    await this.flags.update({ id }, { status, reviewedAt: new Date() });
  }

  // --- spot checks -----------------------------------------------------------

  createSpotCheck(studentId: string, reportId: string, question: string): Promise<SpotCheck> {
    return this.spotChecks.save(this.spotChecks.create({ studentId, reportId, question }));
  }

  findSpotCheck(id: string): Promise<SpotCheck | null> {
    return this.spotChecks.findOne({ where: { id } });
  }

  async markSpotCheckAsked(id: string, now: Date): Promise<void> {
    await this.spotChecks.update({ id, askedAt: IsNull() }, { askedAt: now });
  }

  /**
   * Store the student's answer and the model's verdict. Anything but OK is a
   * quiet flag — the student is never told.
   */
  async answerSpotCheck(
    id: string,
    answer: string | null,
    verdict: SpotCheckVerdict,
    now: Date,
    /** F7: the fragment of the report the grader relied on (already verified against the text). */
    evidence: string | null = null,
  ): Promise<SpotCheck> {
    const check = await this.findSpotCheck(id);
    if (!check) {
      throw new AppError({
        level: ErrorLevel.LOW_BUSINESS,
        service: ServiceCode.FLAGS,
        error: ErrorCode.NOT_FOUND,
        meta: { id },
      });
    }
    check.answer = answer;
    check.verdict = verdict;
    check.answeredAt = now;
    if (check.askedAt === null) check.askedAt = now;
    await this.spotChecks.save(check);

    if (verdict !== SpotCheckVerdict.OK) {
      const why =
        verdict === SpotCheckVerdict.WRONG
          ? 'ответ расходится с отчётом'
          : verdict === SpotCheckVerdict.NO_ANSWER
            ? 'студент ответил «не помню»'
            : 'ответ общий, без конкретики';
      await this.raise({
        studentId: check.studentId,
        reportId: check.reportId,
        kind: FlagKind.SPOT_CHECK_FAILED,
        reason: `Точечный вопрос по выпуску: ${why} (${verdict}). Сам вопрос, ответ и фрагмент отчёта — в карточке.`,
        details: {
          spotCheck: { question: check.question, answer, verdict, quote: evidence },
        },
      });
    }
    return check;
  }
}
