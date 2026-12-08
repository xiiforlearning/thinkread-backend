import type Anthropic from '@anthropic-ai/sdk';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../../config/config.service';
import { globalConfig } from '../../config/global.config';
import { AiPurpose } from '../ai-log/ai-usage.entity';
import { PossibleAiDetails, ReportMetrics } from '../flags/flag.enums';
import { FlagsService, isActiveKind } from '../flags/flags.service';
import { FlagKind, FlagStatus } from '../flags/flag.enums';
import { Report } from '../reports/report.entity';
import { ReportsService } from '../reports/reports.service';
import { Student } from '../students/student.entity';
import { StudentsService } from '../students/students.service';
import { baseForms, cefrOf, cefrRank } from '../words/cefr';
import { LexiconService } from '../words/lexicon.service';
import { ClassSample } from '../flags/class-sample.entity';
import { ClassSamplesService } from '../flags/class-samples.service';
import { weekStart } from '../norms/week';
import { lemmaOf } from '../words/normalize';
import { CefrLevel } from '../words/word.enums';
import { WordsService } from '../words/words.service';
import {
  AI_REASON_SYSTEM_PROMPT,
  AI_REASON_TOOL,
  AI_REASON_TOOL_NAME,
  CLEAN_PROFILE_REASON,
  reasonByRule,
  sampleReason,
} from './ai-reason.prompt';
import { LLM_PORT, LlmPort } from './llm.port';
import {
  buildProfile,
  candidateWords,
  isMeasured,
  judge,
  levelNorm,
  Measured,
  pickFragment,
  Profile,
  SampleNeed,
  sampleNeed,
  usedWords,
  Verdict,
} from './possible-ai.rules';
import {
  ERROR_CATEGORIES,
  ErrorCategory,
  NARRATIVE_TENSES,
  NarrativeTense,
  REPORT_ERRORS_SYSTEM_PROMPT,
  REPORT_ERRORS_TOOL,
  REPORT_ERRORS_TOOL_NAME,
  ReportErrors,
} from './report-errors.prompt';
import { dedupeText, findQuote, proseOf, wordCount } from './report-text';
import { styleOf } from './style-markers';
import { UsageService } from './usage.service';

/** What one report measures to: the stored metrics plus what the card needs from this run. */
export interface Measurement {
  prose: string;
  metrics: Measured;
  /** Verified error quotes, in the order found. */
  errorQuotes: string[];
  /** Model statements dropped because their quote is not in the text. */
  dropped: number;
}

/** A measured report against the student's history — everything a card would show. */
export interface Assessment {
  profile: Profile;
  verdict: Verdict;
  details: PossibleAiDetails;
}

const LEVELS = new Set<string>(Object.values(CefrLevel));
/** Words sent to the model for a level in one call. */
const MAX_UNKNOWN = 20;
/** Earlier reports whose words count as "the student has used this before". */
const VOCAB_HISTORY = 40;

/** Days between the day a sample was written and a report. */
export function sampleAgeDays(writtenOn: string, at: Date): number {
  return Math.abs(at.getTime() - new Date(`${writtenOn}T00:00:00Z`).getTime()) / 86_400_000;
}

/**
 * The Possible AI flag (ТЗ v3 §3). Two steps, both without an opinion from the model:
 * `measure` — one forced-tool call (`report_errors`) returns the errors with exact quotes and
 * categories, the narrative tense and the level of the words the open list does not know;
 * code verifies the quotes and counts the errors, the style markers and the words above the
 * level. `assess` — code builds the profile from the last measured reports and applies the
 * two-of-three rule. Only then one more call words the reason in a sentence (`ai_reason`).
 * Runs after a report is saved (fire-and-forget from `AuthenticityService`); a failure is
 * logged and never reaches the student.
 */
@Injectable()
export class PossibleAiService {
  private readonly logger = new Logger(PossibleAiService.name);
  private remeasuring = false;

  constructor(
    @Inject(LLM_PORT) private readonly llm: LlmPort,
    private readonly usage: UsageService,
    private readonly reports: ReportsService,
    private readonly flags: FlagsService,
    private readonly words: WordsService,
    private readonly lexicon: LexiconService,
    private readonly config: AppConfigService,
    private readonly students: StudentsService,
    private readonly samples: ClassSamplesService,
  ) {}

  /** Measure, store the metrics, raise or refresh the card when the rule says so. */
  async check(report: Report, student: Student): Promise<void> {
    if (!isActiveKind(FlagKind.POSSIBLE_AI)) return;
    const measured = await this.measure(report, student);
    if (!measured) return;
    await this.reports.setAiMetrics(report.id, measured.metrics);
    if (measured.dropped > 0)
      this.logger.log(
        `possible-ai: ${measured.dropped} unverifiable quote(s) dropped for report ${report.id}`,
      );
    const assessment = await this.assess(report, student, measured);
    if (!assessment.verdict.flagged) return;
    const reason = await this.reason(student, assessment.details);
    await this.flags.upsertPossibleAi({
      studentId: report.studentId,
      reportId: report.id,
      reason,
      details: { possibleAi: assessment.details, metrics: measured.metrics },
    });
  }

  /**
   * Catch up on reports that were never measured the v3 way (the profile is built only from
   * those): measure and store, no cards — a card on a month-old report helps nobody.
   */
  async remeasure(limit: number): Promise<number> {
    const reports = await this.reports.unmeasured(limit);
    const students = await this.students.findAll({
      ids: [...new Set(reports.map((r) => r.studentId))],
    });
    const byId = new Map(students.map((s) => [s.id, s]));
    let done = 0;
    for (const report of reports) {
      const student = byId.get(report.studentId);
      if (!student) continue;
      try {
        const measured = await this.measure(report, student);
        // Too short to measure: marked so it is not picked again.
        const metrics: ReportMetrics = measured?.metrics ?? {
          v: 3,
          words: wordCount(proseOf(dedupeText(report.rawText))),
          errorsPer100: 0,
          advanced: 0,
        };
        await this.reports.setAiMetrics(report.id, metrics);
        done += 1;
      } catch (err) {
        this.logger.warn(`possible-ai: remeasure of ${report.id} failed: ${String(err)}`);
      }
    }
    return done;
  }

  /** Fire-and-forget backfill for the owner's button; progress = `ReportsService.countUnmeasured`. */
  remeasureLater(limit: number): boolean {
    // One run at a time: a second click must not double the model spend.
    if (this.remeasuring) return false;
    this.remeasuring = true;
    void this.remeasure(limit)
      .then((n) => this.logger.log(`possible-ai: ${n} report(s) remeasured`))
      .catch((err: Error) => this.logger.warn(`possible-ai: remeasure failed: ${err.message}`))
      .finally(() => {
        this.remeasuring = false;
      });
    return true;
  }

  /** Null = too little prose to judge (§3.3: under `minWords` a report is not assessed). */
  measure(report: Report, student: Student): Promise<Measurement | null> {
    return this.measureProse(proseOf(dedupeText(report.rawText)), student);
  }

  /**
   * A class sample is measured exactly as a report is (§3.7), so the two are comparable; the
   * metrics are stored on the sample. Null = too short, the sample is kept but not used.
   */
  async measureSample(sample: ClassSample, student: Student): Promise<Measured | null> {
    const prose = sample.text.trim();
    // Several runs, the middle one kept: one measurement of a short text is not steady enough
    // for something that sets the norm for months.
    const runs = await Promise.allSettled(
      Array.from({ length: globalConfig.ai.possibleAi.sample.runs }, () =>
        this.measureProse(prose, student),
      ),
    );
    const done = runs.filter(
      (r): r is PromiseFulfilledResult<Measurement | null> => r.status === 'fulfilled',
    );
    if (done.length === 0) throw (runs[0] as PromiseRejectedResult).reason;
    const measured = done
      .map((r) => r.value?.metrics ?? null)
      .filter((m): m is Measured => m !== null)
      .sort((a, b) => a.errorsPer100 - b.errorsPer100);
    const middle = measured[Math.floor((measured.length - 1) / 2)] ?? null;
    await this.samples.setMetrics(sample.id, middle);
    return middle;
  }

  /** The sample a report of `at` is compared with: the newest one, measured and not too old. */
  async sampleFor(studentId: string, at: Date): Promise<ClassSample | null> {
    const sample = await this.samples.latestFor(studentId);
    if (!sample || !isMeasured(sample.metrics)) return null;
    return sampleAgeDays(sample.writtenOn, at) <= globalConfig.ai.possibleAi.sample.maxAgeDays
      ? sample
      : null;
  }

  /**
   * Who should write a class sample first, and why (`sampleNeed`) — batch queries only: the
   * newest samples, the metrics of the newest reports, the open and confirmed cards.
   */
  async sampleNeeds(
    studentIds: readonly string[],
    at: Date,
  ): Promise<Map<string, { need: SampleNeed; sample: ClassSample | null }>> {
    const cfg = globalConfig.ai.possibleAi;
    const [samples, metrics, cards] = await Promise.all([
      this.samples.latestByStudent(studentIds),
      this.reports.recentMetrics(studentIds, cfg.history, cfg.minWords),
      this.flags.aiCardsOf(studentIds),
    ]);
    const out = new Map<string, { need: SampleNeed; sample: ClassSample | null }>();
    for (const id of studentIds) {
      const sample = samples.get(id) ?? null;
      const measured = !!sample && isMeasured(sample.metrics);
      const old = !!sample && sampleAgeDays(sample.writtenOn, at) > cfg.sample.maxAgeDays;
      const mine = cards.filter((c) => c.studentId === id);
      const confirmed = mine.some((c) => c.status === FlagStatus.CONFIRMED);
      const need = sampleNeed({
        fresh: measured && !old,
        expired: measured && old,
        history: (metrics.get(id) ?? []).filter(isMeasured),
        confirmedCard: confirmed,
        cleared:
          !confirmed &&
          mine.some(
            (c) =>
              c.status === FlagStatus.DISMISSED &&
              ['clean', 'clean-profile'].includes(c.details?.possibleAi?.trigger ?? ''),
          ),
        cleanProfileCard: mine.some(
          (c) => c.status === FlagStatus.NEW && c.details?.possibleAi?.trigger === 'clean-profile',
        ),
      });
      if (need) out.set(id, { need, sample });
    }
    return out;
  }

  private async measureProse(prose: string, student: Student): Promise<Measurement | null> {
    const cfg = globalConfig.ai.possibleAi;
    const words = wordCount(prose);
    if (words < cfg.minWords) return null;

    // The level of every candidate word: the open list, then our lexicon, then the model.
    const candidates = candidateWords(prose);
    const level = new Map<string, CefrLevel>();
    const unknown: string[] = [];
    for (const word of candidates) {
      const found = cefrOf(word);
      if (found) level.set(word, found.level);
      else unknown.push(word);
    }
    if (unknown.length > 0) {
      const rows = await this.lexicon.findMany([...new Set(unknown.flatMap(baseForms))]);
      for (const word of unknown) {
        const row = baseForms(word)
          .map((f) => rows.get(f))
          .find((r) => r?.cefr);
        if (row?.cefr) level.set(word, row.cefr);
      }
    }
    const ask = unknown.filter((w) => !level.has(w)).slice(0, MAX_UNKNOWN);

    const answer = await this.askErrors(student, prose, ask);
    for (const item of answer.word_levels) {
      const word = String(item?.word ?? '').toLowerCase();
      if (ask.includes(word) && item.cefr && LEVELS.has(item.cefr))
        level.set(word, item.cefr as CefrLevel);
    }

    let dropped = 0;
    const errorQuotes: string[] = [];
    const errorCats: Record<string, number> = {};
    for (const e of answer.errors) {
      const quote = String(e?.quote ?? '').trim();
      const category = (ERROR_CATEGORIES as readonly string[]).includes(e?.category)
        ? (e.category as ErrorCategory)
        : null;
      if (!quote || !category || !findQuote(quote, prose) || errorQuotes.includes(quote)) {
        dropped += 1;
        continue;
      }
      errorQuotes.push(quote);
      errorCats[category] = (errorCats[category] ?? 0) + 1;
    }
    const mechanics = errorCats.MECHANICS ?? 0;
    const language = errorQuotes.length - mechanics;
    const per100 = (n: number): number => Math.round((n / words) * 1000) / 10;

    const from = cefrRank((cfg.aboveLevelFrom[student.level ?? ''] ?? 'B2') as CefrLevel);
    const aboveLevel = candidates.filter((w) => {
      const l = level.get(w);
      return l !== undefined && cefrRank(l) >= from;
    });
    const tense = (NARRATIVE_TENSES as readonly string[]).includes(answer.tense)
      ? (answer.tense as NarrativeTense)
      : null;

    return {
      prose,
      errorQuotes,
      dropped,
      metrics: {
        v: 3,
        words,
        errorsPer100: per100(language),
        advanced: aboveLevel.length,
        errorCats,
        mechanicsPer100: per100(mechanics),
        style: styleOf(prose, tense),
        aboveLevel,
      },
    };
  }

  /** The report against the student's history: profile, groups, the card's details. */
  async assess(report: Report, student: Student, measured: Measurement): Promise<Assessment> {
    const cfg = globalConfig.ai.possibleAi;
    const at = report.createdAt ?? new Date();
    const [earlier, owned, decisions, sample] = await Promise.all([
      this.reports.recentAny(student.id, at, VOCAB_HISTORY, report.id),
      this.words.ownedLemmas(student.id),
      this.flags.aiDecisions(student.id),
      this.sampleFor(student.id, at),
    ]);
    return this.assessWith(
      report,
      student,
      measured,
      earlier,
      owned,
      cfg.history,
      decisions.confirmed,
      decisions.cleared,
      decisions.raised.some(
        (p) =>
          p.reportId !== report.id &&
          weekStart(p.at, this.config.timezone) === weekStart(at, this.config.timezone),
      ),
      sample,
      !!sample && decisions.sampleCleared.includes(sample.writtenOn),
    );
  }

  /** `assess` on given history — no database; what the offline replay runs. */
  assessWith(
    report: Report,
    student: Student,
    measured: Measurement,
    /** The student's earlier reports, newest first. */
    earlier: readonly Report[],
    ownedLemmas: ReadonlySet<string>,
    history: number = globalConfig.ai.possibleAi.history,
    /** Reports with a confirmed card: not "how he usually writes" — kept out of the profile. */
    confirmed: ReadonlySet<string> = new Set(),
    /** The teacher dismissed a clean card and confirmed none: clean is this student's own. */
    cleared = false,
    /** Another Possible AI card of the student was already raised in this report's week. */
    pending = false,
    /** The class sample to lean on (measured, fresh); null = the reports alone. */
    sample: ClassSample | null = null,
    /** The teacher dismissed a `sample` card made with this sample. */
    sampleCleared = false,
  ): Assessment {
    const sampleMetrics = sample && isMeasured(sample.metrics) ? sample.metrics : null;
    const profile = buildProfile(
      earlier
        .filter((r) => !confirmed.has(r.id))
        .map((r) => r.aiMetrics)
        .filter(isMeasured)
        .slice(0, history),
      student.level,
      sampleMetrics,
    );

    // "New for the student": not in earlier reports, not in the dictionary, not in this
    // report's own New words list (§3.2 C, §3.5 rule 6).
    const used = new Set<string>();
    for (const r of earlier) for (const w of usedWords(r.rawText)) used.add(w);
    // What he wrote in class is certainly a word of his own.
    if (sample && sampleMetrics) for (const w of usedWords(sample.text)) used.add(w);
    const ownList = new Set(
      (Array.isArray(report.parsed?.newWords) ? (report.parsed.newWords as unknown[]) : []).map(
        (w) => lemmaOf(String(w)),
      ),
    );
    const isNew = (word: string): boolean =>
      !baseForms(word).some((f) => used.has(f) || ownedLemmas.has(f) || ownList.has(f)) &&
      !used.has(word);
    const newAbove = (measured.metrics.aboveLevel ?? []).filter(isNew);

    const verdict = judge(measured.metrics, newAbove, profile, {
      cleared,
      pending,
      sampleCleared,
      levelUsual: levelNorm(student.level).errorsPer100,
    });
    const details: PossibleAiDetails = {
      groups: verdict.groups,
      trigger: verdict.trigger ?? undefined,
      weight: verdict.weight,
      basis: profile.basis,
      profileReports: profile.reports,
      errors: verdict.errors,
      aboveLevel: verdict.aboveLevel.slice(0, 12),
      style: verdict.markers,
      fragment: pickFragment(measured.prose, verdict.aboveLevel),
      ask: verdict.aboveLevel.slice(0, 2),
      errorQuotes: measured.errorQuotes.slice(0, 40),
      ...(sample && sampleMetrics
        ? {
            sample: {
              writtenOn: sample.writtenOn,
              words: sampleMetrics.words,
              errorsPer100: sampleMetrics.errorsPer100,
            },
          }
        : {}),
    };
    return { profile, verdict, details };
  }

  /** One sentence for the card from the signs already found; the rule-based one on a failure. */
  async reason(student: Student, details: PossibleAiDetails): Promise<string> {
    // Nothing to word: the report is like the student's others, the question is the profile.
    if (details.trigger === 'clean-profile') return CLEAN_PROFILE_REASON;
    if (details.trigger === 'sample' && details.sample)
      return sampleReason(details.sample.errorsPer100, details.groups.length);
    const facts = {
      groups: details.groups,
      clean: details.trigger === 'clean',
      errors: details.errors,
      aboveLevel: details.aboveLevel.slice(0, 5),
      style: details.style.map((m) => ({ id: m.id })),
    };
    try {
      const model = this.config.aiModelAuthenticity;
      const response = await this.llm.complete({
        model,
        maxTokens: 300,
        system: [
          { type: 'text', text: AI_REASON_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } },
        ],
        tools: [AI_REASON_TOOL],
        toolChoice: { type: 'tool', name: AI_REASON_TOOL_NAME },
        messages: [{ role: 'user', content: JSON.stringify(facts) }],
      });
      await this.usage.record(student.id, AiPurpose.AUTHENTICITY, model, response.usage);
      const call = response.content.find(
        (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === AI_REASON_TOOL_NAME,
      );
      const text = String((call?.input as { text?: unknown } | undefined)?.text ?? '').trim();
      if (text) return text.slice(0, 300);
    } catch (err) {
      this.logger.warn(`possible-ai: reason failed, using the rule-based one: ${String(err)}`);
    }
    return reasonByRule(facts);
  }

  private async askErrors(
    student: Student,
    prose: string,
    unknown: string[],
  ): Promise<ReportErrors> {
    const model = this.config.aiModelAuthenticity;
    const response = await this.llm.complete({
      model,
      maxTokens: 4000,
      system: [
        { type: 'text', text: REPORT_ERRORS_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } },
      ],
      tools: [REPORT_ERRORS_TOOL],
      toolChoice: { type: 'tool', name: REPORT_ERRORS_TOOL_NAME },
      messages: [
        { role: 'user', content: JSON.stringify({ text: prose, unknown_words: unknown }) },
      ],
    });
    await this.usage.record(student.id, AiPurpose.AUTHENTICITY, model, response.usage);
    const call = response.content.find(
      (b): b is Anthropic.ToolUseBlock =>
        b.type === 'tool_use' && b.name === REPORT_ERRORS_TOOL_NAME,
    );
    if (!call) throw new Error(`no ${REPORT_ERRORS_TOOL_NAME} call (${response.stop_reason})`);
    const input = call.input as Partial<ReportErrors>;
    return {
      errors: Array.isArray(input.errors) ? input.errors : [],
      tense: (input.tense ?? 'MIXED') as NarrativeTense,
      word_levels: Array.isArray(input.word_levels) ? input.word_levels : [],
    };
  }
}
