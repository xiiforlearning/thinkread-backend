import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBase64,
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { AdminRole } from '../../../domain/admins/admin.entity';
import { SAMPLE_IMAGE_TYPES, SampleImageType } from '../../../domain/ai/sample-transcript.service';
import { FlagKind, FlagStatus } from '../../../domain/flags/flag.enums';
import { GroupLevel } from '../../../domain/groups/level';
import { StudentStatus } from '../../../domain/students/student.enums';
import { WordListScope, WordListStatus } from '../../../domain/words/word.enums';

export class OverviewQueryDto {
  @IsOptional() @IsIn(['this', 'last']) week?: 'this' | 'last';
}

/** ТЗ v3 §4: a presentation mark of the No report table. */
export class PresentationDto {
  @IsIn(['assign', 'done']) action!: 'assign' | 'done';
  /** Local day `YYYY-MM-DD` (a real date: 2026-02-31 is refused); default — today. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsISO8601({ strict: true }) date?: string;
  /** Monday of the week the presentation is for. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  weekStart?: string;
}

/** ТЗ v3 §3.7: a text the student wrote in class, typed or pasted by the teacher as it is. */
export class ClassSampleDto {
  @IsString() @MinLength(1) @MaxLength(6000) text!: string;
  /** Local day `YYYY-MM-DD` it was written; default — today. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsISO8601({ strict: true }) writtenOn?: string;
  /** Where it comes from: "retelling in class, 15 minutes". */
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}

/** §3.7, version 2: a photo of the sheet to read; the Mini App downsizes it before sending. */
export class TranscribeSampleDto {
  /** The image, base64 without the `data:` prefix; about 3 MB of image at most. */
  @IsBase64() @MaxLength(4_200_000) image!: string;
  @IsIn(SAMPLE_IMAGE_TYPES) mediaType!: SampleImageType;
}

export class StudentsQueryDto {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(['good', 'warn', 'bad']) health?: 'good' | 'warn' | 'bad';
  @IsOptional() @IsEnum(StudentStatus) status?: StudentStatus;
  @IsOptional() @Type(() => Number) @IsInt() groupChatId?: number;
}

/** The teacher corrects a word of the student's dictionary: the spelling and/or the translation. */
export class EditWordDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) word?: string;
  /** Empty string clears the translation (the lexicon may fill it again). */
  @IsOptional() @IsString() @MaxLength(200) translation?: string;
}

export class RenameStudentDto {
  /** Owner's label shown everywhere instead of the name; null clears it. */
  @IsOptional() @IsString() @MaxLength(80) displayName?: string | null;
}

export class FlagsQueryDto {
  @IsOptional() @IsEnum(FlagStatus) status?: FlagStatus;
  @IsOptional() @IsEnum(FlagKind) kind?: FlagKind;
  @IsOptional() @IsUUID('4') studentId?: string;
  /** `active` (default) = the kinds in use, `disabled` = the switched-off kinds, `all`. */
  @IsOptional() @IsIn(['active', 'disabled', 'all']) kinds?: 'active' | 'disabled' | 'all';
}

export class ReviewFlagDto {
  /** CONFIRMED or DISMISSED (false alarm); REVIEWED is accepted for the old cards. */
  @IsIn([FlagStatus.CONFIRMED, FlagStatus.DISMISSED, FlagStatus.REVIEWED]) status!:
    | FlagStatus.CONFIRMED
    | FlagStatus.DISMISSED
    | FlagStatus.REVIEWED;
}

export class GroupPatchDto {
  @IsOptional() @IsEnum(GroupLevel) level?: GroupLevel;
  /** D12: the group's name in the dashboard; empty = the Telegram title again. */
  @IsOptional() @IsString() @MaxLength(80) title?: string;
  /** false = the bot is no longer in this chat (or the chat is retired): hide it and stop checking it. */
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateWordListDto {
  @IsString() @MinLength(2) @MaxLength(120) title!: string;
  @IsEnum(WordListScope) scope!: WordListScope;
  @IsOptional() @Type(() => Number) @IsInt() groupChatId?: number;
  @IsOptional() @IsEnum(GroupLevel) level?: GroupLevel;
  /** Free text: one word per line, "word — translation", commas, numbering. */
  @IsString() @MinLength(1) @MaxLength(50_000) text!: string;
}

export class PatchWordListDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) title?: string;
  @IsOptional() @IsEnum(WordListStatus) status?: WordListStatus;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(50_000) text?: string;
}

export class SettingsPatchDto {
  /** `{ "norms.readingPerWeek": 4, ... }` — keys from EDITABLE_SETTINGS. */
  @IsObject() values!: Record<string, unknown>;
}

export class StaffDto {
  @Type(() => Number) @IsInt() telegramUserId!: number;
  @IsOptional() @IsEnum(AdminRole) role?: AdminRole;
  @IsOptional() @IsString() @MaxLength(80) name?: string | null;
}

export class UsageQueryDto {
  /** `YYYY-MM`; default — the current month. */
  @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month?: string;
}

export class ChatTurnDto {
  @IsIn(['teacher', 'ai']) role!: 'teacher' | 'ai';
  @IsString() @MaxLength(4000) text!: string;
}

export class TeacherChatDto {
  @IsString() @MinLength(1) @MaxLength(1000) question!: string;
  /** Previous turns of this conversation (the dashboard keeps them; nothing is stored). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ChatTurnDto)
  history?: ChatTurnDto[];
}

export class SchoolChatDto {
  @IsString() @MinLength(1) @MaxLength(1000) question!: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ChatTurnDto)
  history?: ChatTurnDto[];
}

export class ParentReportDto {
  /** `YYYY-MM`; default — the current month. */
  @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) month?: string;
}

export class RunRemindersDto {
  @IsIn(['CARDS', 'REPORTS']) kind!: 'CARDS' | 'REPORTS';
}
