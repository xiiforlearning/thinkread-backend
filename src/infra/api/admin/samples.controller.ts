import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ErrorCode, ErrorLevel, ServiceCode } from '../../../common/codes';
import { AppError } from '../../../common/errors';
import { AppConfigService } from '../../../config/config.service';
import { AdminRole } from '../../../domain/admins/admin.entity';
import { PossibleAiService } from '../../../domain/ai/possible-ai.service';
import {
  SampleTranscriptResult,
  SampleTranscriptService,
} from '../../../domain/ai/sample-transcript.service';
import { ClassSample } from '../../../domain/flags/class-sample.entity';
import { FlagsService } from '../../../domain/flags/flags.service';
import { ClassSamplesService } from '../../../domain/flags/class-samples.service';
import { groupTitle } from '../../../domain/groups/group.entity';
import { localDay } from '../../../domain/norms/week';
import { Student } from '../../../domain/students/student.entity';
import { StudentStatus } from '../../../domain/students/student.enums';
import { StudentsService } from '../../../domain/students/students.service';
import { JwtAuthGuard } from '../auth/guards';
import { CurrentPrincipal, Principal, Roles } from '../auth/principal';
import { ClassSampleDto, TranscribeSampleDto } from './dto';
import { AdminScopeService } from './scope';
import { classSampleView, GroupRef, studentRef } from './serializers';

/**
 * ТЗ v3 §3.7 — the class sample ("эталон"): a text the student wrote in front of the teacher,
 * typed in as it is. Reports are compared with it; the teacher of the group or the owner adds
 * it on the student's page. `samples/needed` lists who should write one first.
 */
@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Roles(AdminRole.OWNER, AdminRole.TEACHER)
@Controller('admin')
export class AdminSamplesController {
  constructor(
    private readonly scope: AdminScopeService,
    private readonly config: AppConfigService,
    private readonly students: StudentsService,
    private readonly samples: ClassSamplesService,
    private readonly possibleAi: PossibleAiService,
    private readonly transcripts: SampleTranscriptService,
    private readonly flags: FlagsService,
  ) {}

  private readonly logger = new Logger(AdminSamplesController.name);

  /** One model call, as for a report; a failure leaves the sample unmeasured ("Measure" retries). */
  private async measure(sample: ClassSample, student: Student): Promise<ClassSample> {
    try {
      await this.possibleAi.measureSample(sample, student);
    } catch (err) {
      // The sample is saved either way; the view says "not measured". Never the text.
      this.logger.warn(`class sample ${sample.id} was not measured: ${String(err).slice(0, 200)}`);
    }
    return this.samples.getById(sample.id);
  }

  @Get('samples/needed')
  @ApiOperation({
    summary:
      'Who should write a class sample first: a confirmed card, reports that were always clean, no profile yet, a sample that is too old',
  })
  async needed(@CurrentPrincipal() principal: Principal): Promise<Record<string, unknown>> {
    const scope = await this.scope.resolve(principal);
    const now = new Date();
    const active = await this.scope.visibleStudents(scope, [StudentStatus.ACTIVE]);
    const ids = active.map((s) => s.id);
    const [needs, groups, byStudent] = await Promise.all([
      this.possibleAi.sampleNeeds(ids, now),
      this.scope.visibleGroups(scope),
      this.students.memberGroupIdsFor(ids),
    ]);
    const titles = new Map(groups.map((g) => [g.chatId, groupTitle(g)]));
    const refsOf = (id: string): GroupRef[] =>
      (byStudent.get(id) ?? [])
        .filter((c) => titles.has(c))
        .map((chatId) => ({ chatId, title: titles.get(chatId) as string }));
    const order = ['CONFIRMED', 'ALWAYS_CLEAN', 'EXPIRED', 'FEW_REPORTS'];
    const rows = active
      .filter((s) => needs.has(s.id))
      .map((s) => {
        const n = needs.get(s.id) as NonNullable<ReturnType<typeof needs.get>>;
        return {
          student: studentRef(s, refsOf(s.id)),
          need: n.need,
          /** The sample he has, when it is too old to set the norm. */
          sample: n.sample ? classSampleView(n.sample, now) : null,
        };
      })
      .sort(
        (a, b) =>
          order.indexOf(a.need) - order.indexOf(b.need) ||
          String(a.student.name).localeCompare(String(b.student.name)),
      );
    return { students: active.length, rows };
  }

  @Get('students/:id/samples')
  @ApiOperation({ summary: "The student's class samples, the newest first (the first one counts)" })
  async list(
    @CurrentPrincipal() principal: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<Record<string, unknown>[]> {
    const scope = await this.scope.resolve(principal);
    await this.scope.student(scope, id);
    const now = new Date();
    return (await this.samples.listFor(id)).map((s) => classSampleView(s, now));
  }

  @Post('students/:id/samples')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Add a class sample (text as written, the day, a note); it is measured like a report right away',
  })
  async add(
    @CurrentPrincipal() principal: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ClassSampleDto,
  ): Promise<Record<string, unknown>> {
    const scope = await this.scope.resolve(principal);
    const student = await this.scope.student(scope, id);
    const today = localDay(new Date(), this.config.timezone);
    const writtenOn = dto.writtenOn ?? today;
    if (writtenOn > today) {
      throw new AppError({
        level: ErrorLevel.LOW_BUSINESS,
        service: ServiceCode.FLAGS,
        error: ErrorCode.VALIDATION,
        message: 'writtenOn is in the future',
        meta: { writtenOn },
      });
    }
    const sample = await this.samples.add({
      studentId: student.id,
      // A NUL byte is valid JSON and invalid in Postgres `text`: the failed INSERT would log it.
      text: dto.text.split('\u0000').join('').trim(),
      writtenOn,
      note: dto.note?.trim() || null,
      addedBy: principal.telegramUserId,
    });
    return classSampleView(await this.measure(sample, student), new Date());
  }

  @Post('students/:id/samples/transcribe')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Read a photo of the sheet word for word (mistakes kept, unreadable words as [?]); nothing is saved — the teacher checks the text and adds the sample',
  })
  async transcribe(
    @CurrentPrincipal() principal: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TranscribeSampleDto,
  ): Promise<SampleTranscriptResult> {
    const scope = await this.scope.resolve(principal);
    const student = await this.scope.student(scope, id);
    return this.transcripts.transcribe(student.id, {
      mediaType: dto.mediaType,
      base64: dto.image,
    });
  }

  @Post('samples/:id/measure')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Measure a sample again (the model was not reached the first time)' })
  async remeasure(
    @CurrentPrincipal() principal: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<Record<string, unknown>> {
    const scope = await this.scope.resolve(principal);
    const sample = await this.samples.getById(id);
    const student = await this.scope.student(scope, sample.studentId);
    return classSampleView(await this.measure(sample, student), new Date());
  }

  @Delete('samples/:id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take a sample back (entered by mistake); the row is kept, not used' })
  async remove(
    @CurrentPrincipal() principal: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ removed: true }> {
    const scope = await this.scope.resolve(principal);
    const sample = await this.samples.getById(id);
    await this.scope.student(scope, sample.studentId);
    await this.samples.remove(sample.id);
    await this.flags.dismissSampleCards(sample.studentId, sample.writtenOn);
    return { removed: true };
  }
}
