import { globalConfig } from '../../../config/global.config';
import { StaffMember } from '../../../domain/admins/access.service';
import { isMeasured } from '../../../domain/ai/possible-ai.rules';
import { sampleAgeDays } from '../../../domain/ai/possible-ai.service';
import { ClassSample } from '../../../domain/flags/class-sample.entity';
import { Flag } from '../../../domain/flags/flag.entity';
import { kindsOf, reasonsOf } from '../../../domain/flags/flags.service';
import { Group, groupTitle } from '../../../domain/groups/group.entity';
import { MembershipCheck } from '../../../domain/membership/membership-check.entity';
import { Report } from '../../../domain/reports/report.entity';
import { Health } from '../../../domain/students/health';
import { displayNameOf } from '../../../domain/students/name-validation';
import { Student } from '../../../domain/students/student.entity';
import { ListCoverage } from '../../../domain/words/word-lists.service';
import { WordList, WordListItem } from '../../../domain/words/word-list.entity';
import { reportView } from '../me/serializers';

import { inputView } from '../../../domain/reports/input-stats';

export interface GroupRef {
  chatId: number;
  title: string;
}

/** Short form of a student used in every dashboard list. */
export function studentRef(s: Student, groups: GroupRef[]): Record<string, unknown> {
  return {
    id: s.id,
    name: displayNameOf(s),
    firstName: s.firstName,
    lastName: s.lastName,
    displayName: s.displayName,
    username: s.username,
    status: s.status,
    level: s.level,
    groups,
  };
}

export function studentRow(
  s: Student,
  groups: GroupRef[],
  extra: {
    health: Health;
    silentDays: number;
    week: { reading: number; listening: number; readingNorm: number; listeningNorm: number };
    words: { total: number; learned: number };
    newFlags: number;
  },
): Record<string, unknown> {
  return {
    ...studentRef(s, groups),
    health: extra.health,
    silentDays: extra.silentDays,
    dmBlocked: s.dmBlocked,
    lastActivityAt: s.lastActivityAt,
    registeredAt: s.registeredAt,
    week: extra.week,
    words: extra.words,
    newFlags: extra.newFlags,
  };
}

export function studentDetail(
  s: Student,
  groups: GroupRef[],
  extra: { health: Health; silentDays: number },
): Record<string, unknown> {
  return {
    ...studentRef(s, groups),
    telegramUserId: s.telegramUserId,
    health: extra.health,
    silentDays: extra.silentDays,
    dmBlocked: s.dmBlocked,
    manualAccess: s.manualAccess,
    archiveReason: s.archiveReason,
    archivedAt: s.archivedAt,
    calmUntil: s.dialogState.tiredUntil ?? null,
    lastActivityAt: s.lastActivityAt,
    registeredAt: s.registeredAt,
  };
}

/** §3.7: a class sample with what it measured to; `expired` = too old to set the norm. */
export function classSampleView(sample: ClassSample, now: Date): Record<string, unknown> {
  const m = isMeasured(sample.metrics) ? sample.metrics : null;
  const cats = Object.entries(m?.errorCats ?? {})
    .filter(([cat]) => cat !== 'MECHANICS')
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([cat]) => cat);
  return {
    id: sample.id,
    studentId: sample.studentId,
    writtenOn: sample.writtenOn,
    note: sample.note,
    text: sample.text,
    addedAt: sample.createdAt,
    /** False = too short to measure, or the model was not reached yet ("Measure" retries). */
    measured: m !== null,
    words: m?.words ?? null,
    errorsPer100: m?.errorsPer100 ?? null,
    /** The error categories he makes most in class. */
    typical: cats,
    expired: sampleAgeDays(sample.writtenOn, now) > globalConfig.ai.possibleAi.sample.maxAgeDays,
  };
}

export function flagView(
  f: Flag,
  student: Student | null,
  groups: GroupRef[],
  report: Report | null,
  /** Possible AI: the card is beyond the weekly limit — shown folded, below the strongest. */
  overLimit = false,
  /** Possible AI: the student's newest class sample, to read next to the report. */
  classSample: ClassSample | null = null,
): Record<string, unknown> {
  return {
    classSample: classSample ? classSampleView(classSample, new Date()) : null,
    id: f.id,
    kind: f.kind,
    kinds: kindsOf(f),
    /** Possible AI: the strength of the card (groups first) — the list is sorted by it. */
    weight: f.details?.possibleAi?.weight ?? null,
    overLimit,
    /** The typing counters of the flagged report, when the Mini App sent them. */
    input: report ? inputView(report.inputStats) : null,
    status: f.status,
    reason: f.reason,
    reasons: reasonsOf(f),
    details: f.details ?? {},
    createdAt: f.createdAt,
    reviewedAt: f.reviewedAt,
    student: student ? studentRef(student, groups) : null,
    report: report ? reportView(report) : null,
  };
}

export function groupView(
  g: Group,
  extra: {
    members: number;
    teachers: Array<{ telegramUserId: number; name: string | null }>;
    week: {
      reading: number;
      listening: number;
      students: number;
      /** Windows of the running week that are over — the rates are "on track by these". */
      windowsClosed: number;
      windows: number;
    } | null;
  },
): Record<string, unknown> {
  return {
    chatId: g.chatId,
    title: groupTitle(g),
    /** The chat's title in Telegram, when the owner gave the group another name (D12). */
    telegramTitle: g.displayTitle ? g.title : null,
    level: g.level,
    isActive: g.isActive,
    members: extra.members,
    teachers: extra.teachers,
    teachersRefreshedAt: g.teachersRefreshedAt,
    /** Share of members who met each norm this week (0..1). */
    week: extra.week,
    createdAt: g.createdAt,
  };
}

export function membershipCheckView(c: MembershipCheck): Record<string, unknown> {
  return {
    id: c.id,
    startedAt: c.startedAt,
    finishedAt: c.finishedAt,
    checked: c.checked,
    archived: c.archived,
    restored: c.restored,
    levelChanged: c.levelChanged,
    failedGroups: c.details?.failedGroups ?? [],
    details: c.details,
  };
}

export function wordListView(
  l: WordList,
  group: GroupRef | null,
  coverage: ListCoverage | null,
  items?: WordListItem[],
): Record<string, unknown> {
  return {
    id: l.id,
    title: l.title,
    scope: l.scope,
    group,
    level: l.level,
    status: l.status,
    createdBy: l.createdBy,
    createdAt: l.createdAt,
    updatedAt: l.updatedAt,
    coverage,
    ...(items
      ? { items: items.map((i) => ({ id: i.id, word: i.word, translation: i.translation })) }
      : {}),
  };
}

export function staffView(s: StaffMember): Record<string, unknown> {
  return { ...s };
}
