/**
 * Domain defaults. `.env` holds only secrets/infrastructure; everything a
 * teacher might want to tune lives here. Later these become the fallback for
 * values stored in the `settings` table (editable from the admin UI).
 */
export const globalConfig = {
  norms: {
    readingPerWeek: 3,
    listeningPerWeek: 3,
    cardsPerDay: 5,
    /** Weeks start on Monday (ISO), computed in `timezone`. */
    weekStartsOn: 1 as const,
    /** A second report of the same type on the same local day is refused (norm can't be closed in one evening). */
    maxReportsPerTypePerDay: 1,
    /**
     * Submission windows (customer decision 02.11.2026, N1): each of the week's reports of a type
     * belongs to its own window — Mon–Tue, Wed–Thu, Fri–Sun (ISO weekdays, local time). A window
     * closes on its last day; a missed one burns and is never caught up later, a second report
     * in the same window does not open a new slot. The weekly norm is the number of windows.
     */
    slotWindows: [
      [1, 2],
      [3, 4],
      [5, 6, 7],
    ] as readonly (readonly number[])[],
    /**
     * A report counts only with at least this many confirmed new words (owner setting). 0 = a
     * report without new words is accepted and marked "без новых слов".
     */
    minWordsPerReport: 0,
    /** Reports in a row without new words that raise the quiet NO_NEW_WORDS flag. */
    noNewWordsFlagAfter: 2,
    /**
     * The longest report text the form accepts, in characters of the prose (the word list is not
     * counted); longer = the student is asked to shorten (owner setting, customer 02.11.2026).
     */
    maxReportChars: 1500,
    /**
     * The first local day the school counts (YYYY-MM-DD, owner setting). Before it nobody is
     * "silent", the Monday summary raises no flags and sends nothing, reminders stay quiet —
     * the week of the move to ThinkRead is a grace week. Empty = from the beginning.
     */
    startsOn: '2026-10-26',
  },

  cards: {
    /** Correct answers on a stage before the word moves to the next stage (customer: 1). */
    correctToAdvance: 1,
    /** Successes on stage 3 before a word is marked LEARNED (0 = manual only; customer: 1). */
    stage3ToLearned: 1,
    /** Days until the next review after the 1st, 2nd, 3rd+ correct answer; a mistake = tomorrow, intervals are kept. */
    intervalsDays: [1, 3, 7] as readonly number[],
    /** Stage-3 (own sentence) cards shown in a row at most — they cost AI and effort. */
    maxStage3InRow: 2,
  },

  words: {
    /**
     * W6 (teacher, 02.11.2026): A1 vocabulary from a report's list is shown unticked on the
     * confirmation screen and added only if the student ticks it. true = add like any word.
     */
    autoAddBasic: false,
    /** Adding more than this many words at once requires confirmation. */
    bulkImportConfirmThreshold: 5,
    importPreviewTtlHours: 24,
    /** The most words one report can add (owner setting); the rest are left out of the preview. */
    maxPerReport: 30,
    /** The most words a student can add in one local day, from reports, by hand and by import (W4). */
    maxPerDay: 30,
  },

  reminders: {
    cardsTime: '18:00',
    /** 0=Sun … 6=Sat. The last day of each submission window: Tue, Thu, Sun. */
    reportDays: [2, 4, 0] as readonly number[],
    reportsTime: '19:00',
    tiredDays: 3,
  },

  ai: {
    contextMessages: 10,
    contextWindowHours: 24,
    offTopicSoftCap: 3,
    maxToolIterations: 5,
    dailyTokenLimitPerStudent: 200_000,
    spotCheckProbability: 0.2,
    /** A spot check nobody answered for this long counts as NO_ANSWER. */
    spotCheckExpiryDays: 3,
    /** Previous reports of the same type shown to the authenticity check. */
    authenticityHistory: 5,
    /**
     * Style signals (STYLE_MISMATCH, TOO_POLISHED) need this many previous reports with
     * connected prose and measured metrics; with fewer the check only looks at the content
     * signals.
     */
    authenticityMinHistory: 3,
    /** Measured style signals (see AuthenticityService.judgeStyle). */
    style: {
      /** Prose shorter than this is not judged on style at all. */
      minProseWords: 60,
      /** Above-level fragments (verified quotes) needed alongside the error-rate signal. */
      minAdvanced: 2,
      /** STYLE_MISMATCH: errors per 100 words fell to this fraction of the student's usual rate… */
      dropFactor: 3,
      /** …and the usual rate was at least this (a student who always writes clean has no jump). */
      baselineMinErrors: 3,
      /** TOO_POLISHED: errors per 100 words at or below this for the level… */
      cleanErrorsByLevel: {
        PRE_INTERMEDIATE: 1.5,
        INTERMEDIATE: 1.0,
        UPPER_INTERMEDIATE: 0.7,
        ADVANCED: 0.4,
        IELTS: 0.4,
      } as Record<string, number>,
      /** …while the student's usual rate is at least this many times the clean threshold. */
      cleanBaselineFactor: 2,
    },
    /** Self-assessed first-pass % this far above the student's average is a PCT_JUMP flag. */
    pctJumpThreshold: 30,
    /**
     * The Possible AI flag (ТЗ v3 §3): the report is compared with the student's own profile —
     * the last `history` measured reports — by three groups of signs counted by code. Every
     * threshold is here and is tuned on the test set (§6), never hard-coded in the rules.
     */
    possibleAi: {
      /** The profile is the last this many measured reports (both types together). */
      history: 5,
      /** With fewer the report is compared with the level's norm and needs all three groups. */
      minHistory: 3,
      /** Reports with less prose than this are not judged (and are not part of a profile). */
      minWords: 40,
      /** Signals of at least this many groups make a card; three = "high attention". */
      minGroups: 2,
      /** No more than this many cards a week for the whole school; the rest are folded. */
      weeklyLimit: 8,
      errors: {
        /** Group A: errors per 100 words at or below this share of the usual rate… */
        maxShare: 0.5,
        /** …and at least this many per 100 fewer than usual. */
        minDrop: 3,
        /** A student who usually makes fewer errors than this has no group A: B and C decide. */
        lowBaseline: 2,
      },
      /**
       * A very clean report is a card by itself (08.12.2026, on the teacher's seven confirmed
       * cases): at most `maxErrors` per 100 words in at least `minWords` of prose from a
       * student — or, without a profile, a level — that usually makes `minUsual` or more.
       * "Almost nobody writes without mistakes" was the teacher's main sign, and the students
       * who admitted it had no second group to show: short texts, no bookish linkers. On the
       * replay it is about five cards a week; the honest reports of the same students raise
       * none.
       */
      clean: {
        maxErrors: 1,
        minWords: 50,
        minUsual: 4,
        /**
         * A profile that is clean itself proves nothing: the reports may never have been the
         * student's own. Such a student is compared with the level norm until the teacher
         * decides once (dismissed = his own writing), at most one such card a week.
         */
        verifyOwn: true,
      },
      /**
       * The class sample (§3.7): a text written in front of the teacher. `weight` — it counts
       * as this many reports in the style of the profile; `errorsShare` — the student's usual
       * cannot be below this share of the errors he makes in class (class writing is shorter
       * and under stress, so the rate itself is not compared); `minErrors` — "makes errors in
       * class, none in the report" starts from this rate in the sample; after `maxAgeDays` a
       * sample no longer sets the norm (students grow) and a new one is asked for. `runs` —
       * a sample sets the norm for months and is short, where one measurement wobbles (the
       * same 66 words came out as 7.6 and 12.1 errors per 100): it is measured this many
       * times and the middle result is kept.
       */
      sample: { weight: 3, errorsShare: 0.5, minErrors: 4, maxAgeDays: 120, runs: 3 },
      /** Group C: this many words above the level that are new for the student. */
      aboveLevelWords: 3,
      /** A word counts as "above the level" from this CEFR level on. */
      aboveLevelFrom: {
        PRE_INTERMEDIATE: 'B2',
        INTERMEDIATE: 'B2',
        UPPER_INTERMEDIATE: 'C1',
        ADVANCED: 'C2',
        IELTS: 'C2',
      } as Record<string, string>,
      /**
       * What a student of the level usually writes like — the baseline without a profile.
       * Medians of the school's own reports (500 measured, 18.10–30.11.2026); IELTS had none
       * yet and takes the Advanced numbers.
       */
      levelNorms: {
        PRE_INTERMEDIATE: { errorsPer100: 6.8, sentenceLen: 14.5, colloquial: 1.7 },
        INTERMEDIATE: { errorsPer100: 7.4, sentenceLen: 14.5, colloquial: 1.1 },
        UPPER_INTERMEDIATE: { errorsPer100: 6.2, sentenceLen: 15, colloquial: 1.6 },
        ADVANCED: { errorsPer100: 5.6, sentenceLen: 13, colloquial: 2.2 },
        IELTS: { errorsPer100: 5.6, sentenceLen: 13, colloquial: 2.2 },
      } as Record<string, { errorsPer100: number; sentenceLen: number; colloquial: number }>,
      style: {
        /** Group B: deviations from the profile by at least this many markers. */
        minMarkers: 2,
        /** "Bookish" linkers and words (§3.4); "…" stands for the words in between. */
        bookish: [
          'moreover',
          'furthermore',
          'additionally',
          'ultimately',
          'consequently',
          'nevertheless',
          'nonetheless',
          'pivotal',
          'testament',
          'delve',
          'delves',
          'tapestry',
          'underscores',
          'underscore',
          'showcases',
          'highlights',
          'profound',
          'intricate',
          'not only … but also',
          'in conclusion',
          'in addition',
          'as a result',
          'on the other hand',
          'overall',
          'however',
          'therefore',
          'particularly',
        ] as string[],
        /** The linkers above count when there are at least this many… */
        bookishMin: 2,
        /** …and this many times more per 100 words than in the profile. */
        bookishFactor: 2,
        /** The intro-details-moral shape: closing phrases that were never there before. */
        moral: [
          'this shows that',
          'this shows how',
          'this shows us',
          'this teaches us',
          'teaches us that',
          'this highlights',
          'this reminds us',
          'reminds us that',
          'the story shows',
          'the story teaches',
          'the moral of',
          'the lesson is',
          'the main message',
          'serves as a reminder',
          'in conclusion',
          'to sum up',
        ] as string[],
        /** Colloquial marks per 100 words the profile must have for "the colloquial is gone". */
        colloquialUsual: 1,
        /** Prose shorter than this cannot be said to have lost its colloquial tone. */
        colloquialMinWords: 60,
        /** Sentences this many times longer than usual, and at least `sentenceLenMin` words. */
        sentenceLenFactor: 1.4,
        sentenceLenMin: 14,
        /** MECHANICS slips per 100 words the profile must have for "the commas became perfect". */
        mechanicsUsual: 2,
        /** Present tense is a marker when at most this share of the profile is told in it. */
        presentUsualShare: 0.34,
      },
    },
  },

  input: {
    /**
     * The typing tracker of the report field (decision 01.12.2026). Off = soft mode: pastes and
     * one-shot insertions (the keyboard's clipboard, dictation) are only recorded. On = the
     * Mini App refuses them and tells the student to type the report here. Owner setting.
     */
    blockPaste: false,
    /** A single insertion of at least this many characters that is not a paste is a "chunk". */
    chunkChars: 40,
    /** Typed characters per minute nobody reaches on a phone — the line "faster than a person". */
    maxCharsPerMinute: 450,
  },

  flags: {
    /**
     * ТЗ v3 «Два флага» (27.11.2026, §2): the dashboard shows and the checks raise only these
     * kinds. Everything else — Repeat, No words, Generic, Style mismatch, Too polished, the
     * automatic Spot check, the percent jump, the forwarded message, the missed week (now the
     * No report table) — is switched off, not deleted: the code and the old cards stay, and a
     * kind comes back by adding its name here (the teacher's decision only).
     */
    activeKinds: ['POSSIBLE_AI'] as string[],
  },

  health: {
    yellowInactiveDays: 4,
    redInactiveDays: 8,
  },

  /** The school's timezone for "today" / "this week" in the pure helpers; `TZ` overrides it at runtime. */
  timezone: 'Asia/Tashkent',

  schedule: {
    membershipCheckCron: '0 10 1 * *',
    weeklySummaryCron: '0 9 * * 1',
  },

  telegram: {
    maxMessageLength: 4000,
    /** Stay under Telegram's ~30 msg/s broadcast limit. */
    broadcastPerSecond: 25,
  },

  admin: {
    /** Telegram admin custom_title that marks a user as a teacher of the group. Case-insensitive. */
    teacherCustomTitle: 'teacher',
  },
};
