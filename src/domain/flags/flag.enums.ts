/** Quiet flags: a note for the teacher only — never shown to the student, no automatic action. */
export enum FlagKind {
  /**
   * ТЗ v3: the report reads cleaner, smoother and more grown-up than this student writes —
   * signals from at least two of three groups (errors, style, vocabulary). A radar, not proof.
   */
  POSSIBLE_AI = 'POSSIBLE_AI',
  /** Text far above the student's usual level. */
  STYLE_MISMATCH = 'STYLE_MISMATCH',
  /** Too smooth / formal, no personal details — looks generated. */
  TOO_POLISHED = 'TOO_POLISHED',
  /** Sharp jump in self-assessed comprehension without explanation. */
  PCT_JUMP = 'PCT_JUMP',
  GENERIC_RETELLING = 'GENERIC_RETELLING',
  REPEATED_RETELLING = 'REPEATED_RETELLING',
  FORWARDED = 'FORWARDED',
  SPOT_CHECK_FAILED = 'SPOT_CHECK_FAILED',
  /** Not one of the 6 weekly reports handed in — "reason for a presentation" (customer's rule). */
  NORM_MISSED_WEEK = 'NORM_MISSED_WEEK',
  /** Several reports in a row confirmed without a single new word (quiet, for the teacher). */
  NO_NEW_WORDS = 'NO_NEW_WORDS',
}

export enum FlagStatus {
  NEW = 'NEW',
  /**
   * Legacy "seen": what the single button meant before 01.12.2026. Old cards keep it; new
   * decisions are CONFIRMED or DISMISSED.
   */
  REVIEWED = 'REVIEWED',
  /** The teacher checked (questions in class) and the suspicion held. */
  CONFIRMED = 'CONFIRMED',
  /** False alarm — also feedback for tuning the thresholds. */
  DISMISSED = 'DISMISSED',
}

export enum SpotCheckVerdict {
  OK = 'OK',
  VAGUE = 'VAGUE',
  WRONG = 'WRONG',
  NO_ANSWER = 'NO_ANSWER',
}

/** One cited statement of a flag: what the check claims and the student's words it rests on. */
export interface FlagClaim {
  statement: string;
  /** Exact fragment of the flagged report (verified by code before the flag is stored). */
  quote: string;
  /** For REPEATED_RETELLING: the matching fragment of the earlier report. */
  previousQuote?: string;
}

/** Measured language signals of a report's prose; stored per report and compared with history. */
export interface ReportMetrics {
  words: number;
  /** Spelling / grammar slips per 100 words of prose, counted from quotes verified in the text. */
  errorsPer100: number;
  /** Constructions or vocabulary above the student's level, quotes verified in the text. */
  advanced: number;
  /**
   * 3 = measured by the `report_errors` skill and the code markers of ТЗ v3. Only these are
   * comparable with each other: a profile is built from v3 metrics alone.
   */
  v?: 3;
  /** Verified errors per category (MECHANICS included here, but not in `errorsPer100`). */
  errorCats?: Record<string, number>;
  /** Capital letters, full stops, run-on sentences — per 100 words, counted apart. */
  mechanicsPer100?: number;
  /** How the text is written, counted by code (see `StyleFeatures`). */
  style?: {
    sentenceLen: number;
    colloquial: number;
    bookish: number;
    bookishWords: string[];
    punct: number;
    moral: string[];
    tense: 'PAST' | 'PRESENT' | 'MIXED';
  };
  /** Words of the prose above the student's level, as written. */
  aboveLevel?: string[];
}

/** One highlighted span of the fragment shown in a Possible AI card. */
export interface FragmentMark {
  start: number;
  end: number;
  /** `level` = a word above the student's level, `style` = a shift from the usual style. */
  kind: 'level' | 'style';
}

/** Everything the Possible AI card shows (ТЗ v3 §3.6); every number is counted by code. */
export interface PossibleAiDetails {
  /** Groups of signs that fired: A errors, B style, C vocabulary. */
  groups: Array<'A' | 'B' | 'C'>;
  /**
   * `groups` = two groups of three; `clean` = a very clean report alone (08.12.2026);
   * `clean-profile` = a very clean report of a student whose own reports have always been
   * clean and whom the teacher has not checked yet — compared with the level norm;
   * `sample` = a very clean report of a student who makes errors in the class sample (§3.7).
   */
  trigger?: 'groups' | 'clean' | 'clean-profile' | 'sample';
  /** Strength of the card: the groups first, then how far each sign went. Sorts the list. */
  weight: number;
  /** `profile` = compared with the student's own reports, `level` = with the level's norm. */
  basis: 'profile' | 'level';
  profileReports: number;
  errors: {
    now: number;
    usual: number;
    /** The student's typical error categories that are absent from this report. */
    typicalGone: string[];
    /** `clean-profile` only: the level norm the report was compared with. */
    level?: number;
  };
  /** Words above the level that are new for the student (not in earlier reports or the dictionary). */
  aboveLevel: string[];
  /** Style markers that deviate from the profile, with the words or signs behind them. */
  style: Array<{ id: string; evidence: string[] }>;
  /** One or two sentences of the report with what is "not his" highlighted. */
  fragment: { text: string; marks: FragmentMark[] } | null;
  /** Words to ask the meaning of in class. */
  ask: string[];
  /** Verified error quotes (the folded "Errors found" list). */
  errorQuotes: string[];
  /** The class sample the report was compared with (§3.7), when the student had a fresh one. */
  sample?: { writtenOn: string; words: number; errorsPer100: number };
}

/**
 * Everything a flag card shows besides the one-line reasons: per-kind reasons and claims, the
 * numbers behind a style flag and the history they were compared with.
 */
export interface FlagDetails {
  reasons?: Partial<Record<FlagKind, string>>;
  claims?: Partial<Record<FlagKind, FlagClaim[]>>;
  metrics?: ReportMetrics;
  baseline?: { reports: number; errorsPer100: number; advanced: number };
  /** Verified error quotes of the flagged report (what "errorsPer100" counted). */
  errors?: string[];
  /** Verified above-level fragments. */
  advancedQuotes?: string[];
  /** POSSIBLE_AI (ТЗ v3): the groups, the numbers and the fragment of the card. */
  possibleAi?: PossibleAiDetails;
  /** SPOT_CHECK_FAILED (F7): the question, the student's answer and the fragment of the report the grader relied on. */
  spotCheck?: {
    question: string;
    answer: string | null;
    verdict: SpotCheckVerdict;
    /** Exact fragment of the report that confirms or contradicts the answer; verified by code. */
    quote: string | null;
  };
}
