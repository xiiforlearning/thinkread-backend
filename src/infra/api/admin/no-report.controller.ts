import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppConfigService } from '../../../config/config.service';
import { globalConfig } from '../../../config/global.config';
import { AdminRole } from '../../../domain/admins/admin.entity';
import { PresentationsService } from '../../../domain/flags/presentations.service';
import { groupTitle } from '../../../domain/groups/group.entity';
import {
  closedSlots,
  localDay,
  normDue,
  normsStarted,
  recentWeekStarts,
  slotsPerWeek,
  weekBounds,
} from '../../../domain/norms/week';
import { ReportsService } from '../../../domain/reports/reports.service';
import { StudentStatus } from '../../../domain/students/student.enums';
import { StudentsService } from '../../../domain/students/students.service';
import { JwtAuthGuard } from '../auth/guards';
import { CurrentPrincipal, Principal, Roles } from '../auth/principal';
import { OverviewQueryDto, PresentationDto } from './dto';
import { AdminScopeService } from './scope';
import { GroupRef, studentRef } from './serializers';

/**
 * ТЗ v3 §4 — the "No report" flag is one table a week, not cards: who did not meet the weekly
 * norm (reading x/3, listening y/3) and the presentations given for it, so the turn in a weak
 * group goes round. Bookkeeping only: nothing here messages a student or a parent.
 */
@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Roles(AdminRole.OWNER, AdminRole.TEACHER)
@Controller('admin')
export class AdminNoReportController {
  constructor(
    private readonly scope: AdminScopeService,
    private readonly config: AppConfigService,
    private readonly students: StudentsService,
    private readonly reports: ReportsService,
    private readonly presentations: PresentationsService,
  ) {}

  @Get('no-report')
  @ApiOperation({
    summary:
      'Students who did not meet the weekly norm: last week is final from Monday 00:00, this week lists who is already behind by the closed windows; with their presentations',
  })
  async table(
    @CurrentPrincipal() principal: Principal,
    @Query() q: OverviewQueryDto,
  ): Promise<Record<string, unknown>> {
    const scope = await this.scope.resolve(principal);
    const now = new Date();
    const tz = this.config.timezone;
    const starts = recentWeekStarts(now, tz, 2);
    const running = q.week !== 'last';
    const week = running ? starts[0] : starts[1];
    const bounds = weekBounds(new Date(`${week}T12:00:00Z`), tz);
    const closed = running ? closedSlots(week, now, tz) : slotsPerWeek();
    const norms = globalConfig.norms;
    const due = {
      reading: normDue(norms.readingPerWeek, closed),
      listening: normDue(norms.listeningPerWeek, closed),
    };

    // Only those who were students for the whole week answer for it: someone who joined on
    // Saturday did not "miss" Monday's window. The week before `norms.startsOn` is the grace
    // week of the move — nobody is listed.
    const lastDay = new Date(bounds.to.getTime() - 1);
    const active = normsStarted(lastDay, tz)
      ? (await this.scope.visibleStudents(scope, [StudentStatus.ACTIVE])).filter(
          (s) => s.registeredAt < bounds.from,
        )
      : [];
    const ids = active.map((s) => s.id);
    const [counts, closedCounts, groups, byStudent, marks] = await Promise.all([
      this.reports.countsByWeek(ids, [week]),
      this.reports.countsByWeek(ids, [week], closed),
      this.scope.visibleGroups(scope),
      this.students.memberGroupIdsFor(ids),
      this.presentations.summaryFor(ids),
    ]);
    const titles = new Map(groups.map((g) => [g.chatId, groupTitle(g)]));
    const refsOf = (id: string): GroupRef[] =>
      (byStudent.get(id) ?? [])
        .filter((c) => titles.has(c))
        .map((chatId) => ({ chatId, title: titles.get(chatId) as string }));

    const rows = active
      .map((s) => {
        const key = `${s.id}|${week}`;
        const filled = counts.get(key) ?? { reading: 0, listening: 0 };
        const inClosed = closedCounts.get(key) ?? { reading: 0, listening: 0 };
        const behind = inClosed.reading < due.reading || inClosed.listening < due.listening;
        return { s, filled, behind, refs: refsOf(s.id) };
      })
      .filter((r) => r.behind)
      .map((r) => {
        const p = marks.get(r.s.id) ?? PresentationsService.empty();
        return {
          student: studentRef(r.s, r.refs),
          reading: r.filled.reading,
          listening: r.filled.listening,
          presentation: {
            assigned: p.open,
            lastDone: p.lastDone,
            doneCount: p.doneCount,
          },
        };
      })
      // By group, and inside it whoever gave a presentation longest ago (or never) comes first.
      .sort((a, b) => {
        const ga = (a.student.groups as GroupRef[])[0]?.title ?? '';
        const gb = (b.student.groups as GroupRef[])[0]?.title ?? '';
        if (ga !== gb) return ga.localeCompare(gb);
        const da = a.presentation.lastDone?.doneOn ?? '';
        const db = b.presentation.lastDone?.doneOn ?? '';
        if (da !== db) return da.localeCompare(db);
        return String(a.student.name).localeCompare(String(b.student.name));
      });

    return {
      weekStart: week,
      /** Last week is final; the running week changes as windows close. */
      final: !running,
      windows: { closed, total: slotsPerWeek() },
      norm: { reading: norms.readingPerWeek, listening: norms.listeningPerWeek },
      students: active.length,
      today: localDay(now, tz),
      rows,
    };
  }

  @Post('students/:id/presentations')
  @ApiOperation({
    summary: 'Mark "presentation assigned" or "presentation done" with a date (default: today)',
  })
  async mark(
    @CurrentPrincipal() principal: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PresentationDto,
  ): Promise<Record<string, unknown>> {
    const scope = await this.scope.resolve(principal);
    const student = await this.scope.student(scope, id);
    const on = dto.date ?? localDay(new Date(), this.config.timezone);
    const week = dto.weekStart ?? null;
    const by = principal.telegramUserId;
    if (dto.action === 'assign') await this.presentations.assign(student.id, on, week, by);
    else await this.presentations.done(student.id, on, week, by);
    const summary = (await this.presentations.summaryFor([student.id])).get(student.id);
    const p = summary ?? PresentationsService.empty();
    return { assigned: p.open, lastDone: p.lastDone, doneCount: p.doneCount };
  }

  @Delete('presentations/:id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take back a presentation mark made by mistake' })
  async unmark(
    @CurrentPrincipal() principal: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<Record<string, unknown>> {
    const scope = await this.scope.resolve(principal);
    const row = await this.presentations.getById(id);
    await this.scope.student(scope, row.studentId);
    await this.presentations.remove(row.id);
    return { id: row.id, removed: true };
  }
}
