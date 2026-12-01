import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminRole } from '../../../domain/admins/admin.entity';
import { PossibleAiService } from '../../../domain/ai/possible-ai.service';
import { ReportsService } from '../../../domain/reports/reports.service';
import { EnrichmentService } from '../../../domain/ai/enrichment.service';
import { LexiconService } from '../../../domain/words/lexicon.service';
import {
  ReminderPlannerService,
  ReminderRun,
} from '../../../domain/notify/reminder-planner.service';
import {
  WeeklySummary,
  WeeklySummaryRun,
  WeeklySummaryService,
} from '../../../domain/notify/weekly-summary.service';
import { JwtAuthGuard } from '../auth/guards';
import { CurrentPrincipal, Principal, Roles } from '../auth/principal';
import { OverviewQueryDto, RunRemindersDto } from './dto';
import { AdminScopeService } from './scope';

/** Scheduled jobs on demand: reminders and the weekly summary (owner), the summary preview (staff). */
@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Roles(AdminRole.OWNER, AdminRole.TEACHER)
@Controller('admin')
export class AdminOpsController {
  constructor(
    private readonly scope: AdminScopeService,
    private readonly reminders: ReminderPlannerService,
    private readonly summary: WeeklySummaryService,
    private readonly lexicon: LexiconService,
    private readonly enrichment: EnrichmentService,
    private readonly reports: ReportsService,
    private readonly possibleAi: PossibleAiService,
  ) {}

  @Get('words/lexicon-gaps')
  @ApiOperation({
    summary:
      'Owner: how many distinct words of the school have no lexicon entry (no AI translation / CEFR)',
  })
  async lexiconGaps(@CurrentPrincipal() principal: Principal): Promise<{ lemmas: number }> {
    this.scope.assertOwner(await this.scope.resolve(principal));
    return { lemmas: (await this.lexicon.missingForWords()).length };
  }

  @Post('words/enrich-missing')
  @ApiOperation({
    summary:
      'Owner: enrich every word without a lexicon entry in the background (one model call per 25 words); poll lexicon-gaps for progress',
  })
  async enrichMissing(@CurrentPrincipal() principal: Principal): Promise<{ queued: number }> {
    this.scope.assertOwner(await this.scope.resolve(principal));
    const queued = (await this.lexicon.missingForWords()).length;
    if (queued > 0) this.enrichment.enrichMissingLater();
    return { queued };
  }

  @Get('reports/unmeasured')
  @ApiOperation({
    summary:
      'Owner: how many reports are not measured for the Possible AI profile yet (ТЗ v3: errors by category, style, words above the level)',
  })
  async unmeasured(@CurrentPrincipal() principal: Principal): Promise<{ reports: number }> {
    this.scope.assertOwner(await this.scope.resolve(principal));
    return { reports: await this.reports.countUnmeasured() };
  }

  @Post('reports/remeasure')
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

  @Post('reminders/run')
  @ApiOperation({
    summary: "Owner: send today's reminders now (cards or reports; report days ignored)",
  })
  async runReminders(
    @CurrentPrincipal() principal: Principal,
    @Body() dto: RunRemindersDto,
  ): Promise<ReminderRun> {
    this.scope.assertOwner(await this.scope.resolve(principal));
    return dto.kind === 'CARDS'
      ? this.reminders.runCards()
      : this.reminders.runReports(new Date(), true);
  }

  @Get('weekly-summary')
  @ApiOperation({
    summary: 'Preview of the weekly summary (last complete week by default) in scope',
  })
  async preview(
    @CurrentPrincipal() principal: Principal,
    @Query() q: OverviewQueryDto,
  ): Promise<WeeklySummary & { text: string }> {
    const scope = await this.scope.resolve(principal);
    const ids = scope.isOwner ? null : await this.scope.studentIds(scope);
    const summary = await this.summary.build(
      new Date(),
      q.week === 'this' ? 0 : 1,
      ids,
      scope.groupIds,
    );
    return { ...summary, text: this.summary.format(summary, scope.isOwner) };
  }

  @Post('weekly-summary/run')
  @ApiOperation({
    summary: "Owner: flag last week's no-shows and send the summary to the owner and teachers now",
  })
  async runSummary(@CurrentPrincipal() principal: Principal): Promise<WeeklySummaryRun> {
    this.scope.assertOwner(await this.scope.resolve(principal));
    return this.summary.run();
  }
}
