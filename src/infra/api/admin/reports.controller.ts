import { Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ErrorCode, ErrorLevel, ServiceCode } from '../../../common/codes';
import { AppError } from '../../../common/errors';
import { AdminRole } from '../../../domain/admins/admin.entity';
import { PossibleAiService } from '../../../domain/ai/possible-ai.service';
import { FlagsService, isActiveKind, kindsOf } from '../../../domain/flags/flags.service';
import { inputView } from '../../../domain/reports/input-stats';
import { ReportsService } from '../../../domain/reports/reports.service';
import { WordsService } from '../../../domain/words/words.service';
import { JwtAuthGuard } from '../auth/guards';
import { CurrentPrincipal, Principal, Roles } from '../auth/principal';
import { reportView, wordView } from '../me/serializers';
import { AdminScopeService } from './scope';

/**
 * D7: any report of a visible student can be opened in full — text, words, parse, flags.
 * Also the owner's backfill of the Possible AI measurements for older reports.
 */
@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Roles(AdminRole.OWNER, AdminRole.TEACHER)
@Controller('admin/reports')
export class AdminReportsController {
  constructor(
    private readonly scope: AdminScopeService,
    private readonly reports: ReportsService,
    private readonly words: WordsService,
    private readonly flags: FlagsService,
    private readonly possibleAi: PossibleAiService,
  ) {}

  // The fixed paths come before `:id`: Express takes the first route that matches, and `:id`
  // would answer `unmeasured` with "uuid is expected".
  @Get('unmeasured')
  @ApiOperation({
    summary:
      'Owner: how many reports are not measured for the Possible AI profile yet (ТЗ v3: errors by category, style, words above the level)',
  })
  async unmeasured(@CurrentPrincipal() principal: Principal): Promise<{ reports: number }> {
    this.scope.assertOwner(await this.scope.resolve(principal));
    return { reports: await this.reports.countUnmeasured() };
  }

  @Post('remeasure')
  @ApiOperation({
    summary:
      'Owner: measure the newest unmeasured reports in the background (one model call each, no cards for old reports); poll reports/unmeasured for progress',
  })
  async remeasure(@CurrentPrincipal() principal: Principal): Promise<{ queued: number }> {
    this.scope.assertOwner(await this.scope.resolve(principal));
    const queued = Math.min(await this.reports.countUnmeasured(), 300);
    // Already running: nothing new is queued (the earlier run goes on).
    const started = queued > 0 && this.possibleAi.remeasureLater(queued);
    return { queued: started ? queued : 0 };
  }

  @Get(':id')
  @ApiOperation({
    summary: 'One report in full: raw text, the words it added, the parse, its flags',
  })
  async one(
    @CurrentPrincipal() principal: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<Record<string, unknown>> {
    const scope = await this.scope.resolve(principal);
    const report = await this.reports.findById(id);
    if (!report) {
      throw new AppError({
        level: ErrorLevel.LOW_BUSINESS,
        service: ServiceCode.REPORTS,
        error: ErrorCode.NOT_FOUND,
        meta: { id },
      });
    }
    // Visibility is the student's: a teacher sees only the reports of their groups.
    await this.scope.student(scope, report.studentId);
    const [words, flags] = await Promise.all([
      this.words.bySourceReport(report.id),
      this.flags.byReport(report.id),
    ]);
    return {
      ...reportView(report),
      rawText: report.rawText,
      isForwarded: report.isForwarded,
      slot: report.slot,
      parsed: report.parsed,
      aiMetrics: report.aiMetrics,
      /** The typing counters of the Mini App and what they mean; null for older reports. */
      input: inputView(report.inputStats),
      words: words.map(wordView),
      // Only the kinds in use: the cards of the switched-off kinds are not shown in feeds.
      flags: flags
        .filter((f) => kindsOf(f).some(isActiveKind))
        .map((f) => ({ id: f.id, status: f.status, kinds: kindsOf(f) })),
    };
  }
}
