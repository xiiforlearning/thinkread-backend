# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Project overview

**ThinkRead** — AI Telegram bot for an English school: students send free-text reports on
reading and listening, keep a personal vocabulary and practise it with 3-stage cards; the AI
understands intent and calls tools (no slash commands). On top of the bot: a Telegram Mini App
(student + admin views) and a web dashboard for the school owner, both backed by the REST API in
this repo.

The product spec lives in Notion (workspace **ThinkRead → 📜 Документация**). Read
"Поверхностное ТЗ" for the data model and error codes, "AI-агент и инструменты" for the AI layer,
"План разработки" for the build order. Keep Notion and code in sync when a decision changes.

**Decision 01.10.2026 — the student uses only the Mini App.** The bot in private chat is a
door: every message gets one line and an "open the app" button (`WEBAPP_URL`), plus reminders
later. No free-text AI chat for students: AI sits behind forms as structured, forced-tool calls
(report intake, word list parsing, enrichment, sentence check, authenticity, spot-check grading).
Registration (first and last name) happens in the Mini App. The dialog `AgentService` and its
tools stay in the code for the teacher's per-student chat and as a fallback, but no student
traffic goes through them.

**Current stage:** flags v3 («Два флага», see "Flags v3" below) on top of stages 6–8: REST API
(`/auth/*`, all `/me/*` including cards, `/admin/*`), the Mini App and the web dashboard (repo `thinkread-frontend`) on it, scheduled
reminders, the Monday summary with the `NORM_MISSED_WEEK` flag, the teacher's AI chat and the
parents' report (`domain/notify`, `infra/scheduler`, `TeacherChatService`). Next: production
rollout (hosting, the real bot, `AI_MODE=anthropic`) and polishing with the customer.

### Mini App and dashboard (repo `xiiforlearning/thinkread-frontend`)

- Separate repository and Vite project (React 19 + TS, TanStack Query, React Router with hash
  routing), deployed on Vercel; it was split out of `frontend/` here with its history. Changes to
  `me/serializers.ts` or `admin/serializers.ts` must be mirrored there by hand (`src/api/types.ts`,
  `src/admin/api.ts`).
- UI = ThinkRead Design System: `src/ui/tokens.css` and `components.css` are verbatim copies of
  the artifact, `src/ui/components.tsx` is the React port of its bundle. Screens are transcribed
  from the artboards of «ThinkRead — кликабельный дизайн»; keep them in sync when a screen changes.
- `src/api/types.ts` mirrors `me/serializers.ts`; `Api` (client.ts) has two implementations:
  `HttpApi` (real backend, JWT in sessionStorage) and `MockApi` (in-memory demo with the same
  rules). The mock runs only on request (`?demo=1` in the URL or `VITE_DEMO=1` at build time) —
  that is the demo; a plain browser otherwise gets the "open in Telegram" screen
  (`VITE_BOT_USERNAME`). The dashboard shows its demo buttons under the same condition.
- Commands: `pnpm dev | build | lint | typecheck | format`. `pages.yml` deploys the demo to
  GitHub Pages; the production build goes to `WEBAPP_URL`.
- **Dashboard** = the second Vite page `admin.html` → `src/admin/`: `api.ts` (`AdminApi` types
  mirror `admin/serializers.ts`; `HttpAdminApi`), `mock.ts` (`MockAdminApi`, the demo school),
  `session.tsx` (sign-in with the bot's one-time code → `POST /auth/code/verify`; dev token;
  demo; JWT in localStorage), `Shell.tsx` (sidebar + optional list pane), `screens/` transcribed from the
  AdminOverview / AdminStudents / AdminFlags / AdminGroups / AdminSettings artboards. Desktop
  variants of the components (`desktop` prop, `NavItem`, `HealthDot`, `ChatMessage`, `Composer`)
  live in `components.tsx`, layout classes `ad-*` in `admin.css`. `AdminApi.features` marks the
  stage-8 AI features (teacher chat, parents' report) that only the mock serves for now.

### REST API (`infra/api`)

- Auth: `telegram-signature.ts` verifies initData (`HMAC("WebAppData", token)`) and the legacy
  Login Widget (`SHA256(token)`). The dashboard signs in with a one-time code
  (`domain/admins/login-codes.service.ts`): `POST /auth/code/request` makes the bot DM the owner a
  6-digit code, a teacher gets one by writing anything to the bot (`BotUpdate.onMessage`), and
  `POST /auth/code/verify` → `AuthService.codeLogin()` turns it into the staff JWT. Codes live in
  memory, hashed, 5 minutes, single use, 5 wrong guesses burn them, a resend no sooner than 30 s.
  `AuthService.webApp()` calls `RegistrationService.resolve()` and
  signs a JWT whose claims carry `studentId`, status and roles. The owner and teachers are group
  admins, so `RegistrationService.resolve(user, { staff: true })` answers `STAFF` instead of
  registering them as students; the Mini App then hands them to `admin.html` with the same JWT
  (`openDashboard()` writes the dashboard's localStorage session). A staff member who already is
  an ACTIVE student keeps the student flow and gets a dashboard link in the profile. `JwtAuthGuard` → `req.principal`,
  `StudentGuard` → `req.student` (ACTIVE only unless `@AllowPendingName()`), `@Roles()` for staff.
- Every success is `{ data }` (lists return `{ data, meta: { nextCursor } }`), every failure
  `{ error: { code, message, details? } }` with the `{level}{service}{error}` code; the HTTP
  status comes from the error code table in `common/http.ts`.
- Controllers are thin (DTO validation with class-validator, serializers in `me/serializers.ts`);
  rules live in domain services. `ReportIntakeService` (domain/ai) is the form-side twin of the
  chat tools: one forced-tool parse of the fields, `missingListeningFields`, a draft in
  `dialog_state.reportDraft` (`stage: CLARIFY`) while the student answers one clarification,
  then one forced-tool call for the student's word list (`ReportWordsService`, skill
  `report_words`) and a `CONFIRM_WORDS` draft — **the report is saved and counted only when the
  student confirms the list** (`POST /me/reports/:draftId/confirm`; `/discard` = back to the
  form, `GET /me/reports/draft` resumes). Customer decision 02.11.2026: words come only from the
  student's explicit list (heading optional), never from the retelling, nothing is suggested; an
  empty list is accepted and marked `noNewWords`. **W6 (teacher 02.11.2026):** `report_words`
  also returns, per word, `context` (the student's own sentence with the word, verified by
  `findQuote`, else found by `sentenceWith()` in `report-text.ts`) → the card's `example`;
  `suggested_translation` only when the student wrote none — by the meaning in this report,
  never the dictionary-first sense (`will` → «воля», not «завещание»); `basic` (A1, the model's
  mark or `words/basic.ts`) → shown unticked and added only if the student ticks it
  (`words.autoAddBasic` = false). `DraftWord` carries `suggested`, `context`, `basic`;
  `confirm()` attaches the draft's context and translation to words the screen sends bare, `norms.minWordsPerReport` (owner setting,
  default 0) can demand a minimum (409 `WORDS_REQUIRED`), two no-word reports in a row raise the
  quiet `NO_NEW_WORDS` flag, `words.maxPerReport` caps one report. `SpotCheckGraderService`
  grades the Mini App answer with one forced-tool call; the verdict is never returned to the
  student.
- Env: `JWT_SECRET` (required), `WEBAPP_URL`, `CORS_ORIGINS`. Throttling: 60 req/min per IP,
  stricter on auth and AI endpoints.
- HTTP log (`common/http-log.ts`, `LOG_HTTP` = `full` by default / `summary` / `off`): one line
  per request after the response — method, path, status, duration, caller (`student:<id>`,
  `tg:<id>:<roles>`, `bearer`, `anon`), request and response bodies. `redact()` hides
  credentials (`initData`, `hash`, `token`, `code`, `password`) and replaces report texts
  (`text`, `summary`, `unclearParts`) with their length; `error.code` stays. `/health` is skipped.
- `/admin/*` (`api/admin`): `@Roles(OWNER, TEACHER)`; `AdminScopeService` turns the principal
  into a scope — the owner sees everything, a teacher only the active groups they teach
  (`AccessService.visibleGroupIds`) and the students in them; owner-only actions call
  `scope.assertOwner()`. Lists are built from batch queries (`ReportsService.countsByWeek`,
  `WordsService.countsFor`, `FlagsService.countNewByStudent`), never per student.
  `domain/students/health.ts` is the one health function (silence days + blocked bot) for the
  dashboard, the Mini App and the summary. Teacher's feedback 02.11.2026 (D1–D3, D7):
  `GET /admin/overview` carries `stats.reportsThisWeek/reportsLastWeek` (raw counts with the
  reading/listening split), `flagsRaisedThisWeek`, `aiMonth` (owner only), `latestReports`
  (20 newest reports with the student and the week cell) and a `topReaders` ranked by the norm
  (both norms met → filled windows → reports → pages; students with a REVIEWED flag on a report
  of the week are excluded — `FlagsService.confirmedInWeek`). `GET /admin/reports/:id`
  (`AdminReportsController`) returns any visible report in full — raw text, parse, AI metrics,
  the words it added, its flags; the dashboard opens it from every feed.
- Settings: `SettingsService` keeps owner overrides of `globalConfig` in the `settings` table and
  writes them into `globalConfig` in place at boot and on every change, so the rest of the code
  keeps reading `globalConfig`. Only the keys in `EDITABLE_SETTINGS` (with ranges) can change.

### AI layer (`domain/ai`)

- `LLM_PORT` is the only way to reach the model; `infra/ai/AnthropicModule` provides it globally
  and `AI_MODE` picks the adapter: `anthropic` (API key), `claude-cli` (`ClaudeCliLlmAdapter`
  runs the local Claude Code CLI with `--json-schema`, signed in with the developer's account —
  development and demos without a key) or `fake` (`FakeLlmAdapter`, deterministic, CI; the
  default when there is no key).
- **AI skills** (`domain/ai/skills.ts`): every job the product gives the model is one entry —
  system prompt, forced tool, example input and a rule-based `simulate()` (`simulate.ts`). The
  services build their requests from the same prompt files; the fake adapter and
  `pnpm ai:skill <name> "<text>"` look skills up here. A new AI feature = a `*.prompt.ts`, a
  skill entry with a simulator, a spec, and an eval case.
- A tool = one class implementing `AgentTool` (`name`, `description`, JSON-schema `inputSchema`,
  `handle(input, ctx)`), registered in `TOOL_CLASSES` in `ai.module.ts`. Tools get the caller via
  `ctx.student` — never accept a student id from the model. Return `{ data }` (short JSON for the
  model) and optionally a `keyboard`.
- Prompt caching: `buildSystemPrompt()` and the sorted tool list are the cached prefix — keep them
  free of dates, names and counters. Volatile context goes into `buildStateBlock()` on the current
  user turn. A cache miss on a follow-up turn is logged as a warning.
- History (`ai_messages`) stores user text and the assistant's final text only; every call is
  logged to `ai_usage` with an estimated cost (`usage.service.ts` pricing table).
- Prompt/tool changes: run `pnpm ai:eval` (real API) and keep `scripts/ai-eval.cases.json` growing.

### Reports and flags (`domain/reports`, `domain/flags`)

- Words of a report are extracted by `report_words` (`report-words.prompt.ts`) from the
  student's text alone, in dictionary forms (`NEW_WORDS_DESCRIPTION`: infinitive without "to",
  singular; a phrasal verb only when the particle changes the meaning, otherwise one word —
  customer decision 25.10.2026), with the student's own translations, proper names skipped. The
  field parse (`parsed_report`) does not touch words. `extractWordList()` in `words/normalize.ts`
  is the rule-based twin (fake adapter, model-outage fallback).
- `listening-fields.ts` is the source of truth for what a listening report must contain per
  `ListeningMethod`; the tool returns `missing_fields` and the model asks for exactly those.
  A retelling shorter than `MIN_RETELLING_CHARS` counts as missing.
- **Submission windows (N1, customer 02.11.2026):** a week has three windows per report type —
  Mon–Tue, Wed–Thu, Fri–Sun (`norms.slotWindows`, local days; `slotOf()`, `slotViews()`,
  `daysLeftInSlot()` in `norms/week.ts`). A report is stamped with `reports.slot` when saved;
  `ReportsService.weekProgress()` / `countsByWeek()` / `calendar()` count **filled windows**
  (`COUNT(DISTINCT slot)`), not reports, against the owner's weekly norm. A second report in an
  already filled window is saved (words included) but opens no slot — the intake answers
  `slotClosed: true`; a missed window burns (`state: missed`). Report reminders go out on the
  last day of each window (`reminders.reportDays` = Tue, Thu, Sun) and speak of the window that
  closes. For the AI (N2) `StudentFactsService` / `SchoolFactsService` count `weeksMet` over
  completed weeks only and describe the current week as "ещё идёт, окно N закрывается <дата>";
  the level comes from `students.level`, `dmBlocked` is explained in the prompts as Telegram's
  "bot was blocked" on send, never guessed at.
- **Daily word cap (W4):** `words.maxPerDay` (30, owner setting) across reports, manual adds and
  imports — `WordsService.dailyRoom()`; the words beyond it are left out and reported as
  `droppedDaily`, never silently.
- One report per type per local day (`norms.maxReportsPerTypePerDay`, customer decision): the
  save tools return `reason: DAILY_LIMIT` without saving, and the state block tells the model
  what was already handed in today so it does not ask follow-up questions.
- Customer decisions of 30.09.2026 live in `globalConfig`: 1 correct answer per card stage,
  learned after 1 success on stage 3, intervals 1/3/7 kept after a mistake, ≤2 stage-3 cards in
  a row; `words.priority` (HIGH for manually added and teacher-list words) orders the queue;
  `FlagKind.NORM_MISSED_WEEK` = no reports at all in a week; `AiPurpose.TEACHER_CHAT` for the
  teacher's per-student AI chat (stage 7). Enum changes need a hand-written CHECK rewrite in the
  migration — TypeORM does not diff CHECK expressions.
- `AuthenticityService` (in `domain/ai`) runs after a save via `checkLater()` (first the Possible AI check, then the legacy checks) — fire-and-forget,
  never awaited by the tool. The model never judges (teacher's decisions of 02.11.2026, F1–F5):
  one forced-tool call `report_evidence` returns **observations with exact quotes** — content
  findings (`GENERIC_RETELLING`, `REPEATED_RETELLING`, the latter with a quote from the earlier
  report too), every language error of the prose and the fragments above the student's level.
  Code verifies each quote against the student's text (`findQuote` in `report-text.ts`; the AI
  summary is never an input), stores `ReportMetrics` (`reports.ai_metrics`: words, errors per
  100, advanced fragments) and decides the style flags from the numbers: `STYLE_MISMATCH` /
  `TOO_POLISHED` need a baseline of ≥ `ai.authenticityMinHistory` measured connected reports of
  the same type and the thresholds in `globalConfig.ai.style`. Deterministic signals stay in
  code: forwarded message, first-pass % jump, the same episode of a series handed in twice
  (F10). `dedupeText()` drops a message sent twice before parsing (F9). One card per report:
  several signals become `flags.kinds` with per-kind `reasons` and `claims` in `details`
  (`FlagsService.raise` merges). Flags are quiet: never mentioned to the student, no automatic
  action. Offline replay on real flags: an eval script kept outside the repository (students'
  texts).
- Spot checks: for no-transcript listening reports the check may plant a question
  (`spotCheckProbability`); it lives in `dialogState.pendingSpotCheckId`, is shown in the state
  block until answered, and expires to `NO_ANSWER` after `spotCheckExpiryDays`. **F7:** the
  grader (`spot_check_grade`) sees the whole `rawText`, not the retelling alone; OK needs one
  concrete detail in the student's own words (no verbatim quote), VAGUE is only "fits any
  episode", WRONG only a contradiction; it returns `evidence`, kept when `findQuote` finds it,
  and the flag's `details.spotCheck = { question, answer, verdict, quote }` shows all three on
  the card.

### Flags v3 — «Два флага» (ТЗ 27.11.2026, decisions 01.12.2026)

- **Two flags are in use: Possible AI and No report.** `globalConfig.flags.activeKinds`
  (`['POSSIBLE_AI']`) is the switch: `FlagsService.raise()` is a no-op for any other kind, lists
  and counters see only the kinds in use (`visibility: 'active' | 'disabled' | 'all'`,
  `GET /admin/flags?kinds=disabled` shows the old cards), `AuthenticityService.legacyCheck`
  does not call the model while none of its kinds is on, a planted spot check is neither
  created nor shown. Nothing was deleted: a kind comes back by adding its name to the list
  (the teacher's decision only). Everything in "Reports and flags" above about
  GENERIC / REPEATED / STYLE_MISMATCH / TOO_POLISHED / PCT_JUMP / FORWARDED / spot checks /
  NO_NEW_WORDS / NORM_MISSED_WEEK describes those switched-off kinds.
- **Statuses:** `CONFIRMED` (the teacher checked in class and it held) and `DISMISSED` (false
  alarm) are the decisions; `REVIEWED` is the legacy "seen" of old cards and is not set any
  more. Only CONFIRMED (and legacy REVIEWED) takes a student out of the week's Top 3.
- **Possible AI** (`domain/ai/possible-ai.service.ts`, rules in `possible-ai.rules.ts`, config
  `globalConfig.ai.possibleAi` — every threshold lives there). Two steps, no opinion from the
  model: `measure()` — one forced-tool call `report_errors` (`report-errors.prompt.ts`) returns
  every language error of the prose with an exact quote and a category (ARTICLE, PREPOSITION,
  TENSE, AGREEMENT, SPELLING, WORD_ORDER, WORD_FORM, WORD_CHOICE; MECHANICS is counted apart),
  the narrative tense and the CEFR level of the words the open list does not know; code
  verifies the quotes (`findQuote`), counts errors per 100 words, the style features
  (`style-markers.ts`: sentence length, colloquial marks, bookish linkers, dashes, a closing
  moral, tense) and the words above the level (`words/cefr.ts` + `cefr-list.ts`, the open
  CEFR-J / Octanove lists; then `word_lexicon`; then the model for the rest). The result is
  `reports.ai_metrics` with `v: 3` — **only v3 metrics are comparable; a profile is built from
  them alone.** `assess()` — the profile = the last 5 measured reports of both types
  (`buildProfile`; fewer than 3 → the level's norm and all three groups needed), then
  `judge()`: group A (errors ≤ 50 % of the usual and ≥ 3 per 100 fewer; off when the student
  usually makes < 2), group B (≥ 2 style markers that depart from the profile), group C (≥ 3
  above-level words that are new for the student — not in earlier reports, the dictionary or
  this report's New words; quoted text and names are skipped). Two groups of three = a card,
  three = "high attention"; under 40 words of prose a report is not judged. Only then
  `ai_reason` words the reason in one sentence (rule-based fallback). The card is
  `FlagsService.upsertPossibleAi` (its own card, never merged), `details.possibleAi` carries
  groups, weight, numbers, the highlighted fragment, the words to ask about.
- **Clean report (08.12.2026, the teacher's seven confirmed cases):** a very clean report is a
  card by itself — `ai.possibleAi.clean`: at most 1 error per 100 words in ≥ 50 words of prose
  while the student's usual (or, without a profile, the level norm) is ≥ 4
  (`Verdict.trigger = 'clean'`, `details.possibleAi.trigger`). The confirmed students had no
  second group to show — short clean texts from the first report on — and the two-of-three
  rule caught none of them; on the replay this adds about four cards a week and raises none
  on their later honest reports. The teacher's decisions teach the rule
  (`FlagsService.aiDecisions`): a CONFIRMED report is left out of the profile, so the
  student's "usual" does not become clean; a DISMISSED clean card with nothing confirmed
  means clean is the student's own writing — the level norm does not flag him again
  (`judge(..., { cleared })`). **A profile that is clean itself (09.12.2026):** the profile is
  the last reports whatever they are, so a student who never wrote them himself has "clean"
  as his usual and would never be flagged. `ai.possibleAi.clean.verifyOwn`: when the own
  profile is under `clean.minUsual`, a very clean report is compared with the level norm
  (`levelNorm()`) — `Verdict.trigger = 'clean-profile'`, fixed reason `CLEAN_PROFILE_REASON`
  (no model call), `details.possibleAi.errors.level`. The teacher looks once in class:
  DISMISSED clears the student for good (`cleared`), CONFIRMED keeps the check on; one such
  card a week per student, decided or not (`aiDecisions().raised`). On the replay: 5
  students in 5 weeks, 5–7 cards, two of them
  the teacher's confirmed cases.
- **Class sample, §3.7 (09.12.2026)** — `class_samples` (`domain/flags/class-sample.entity.ts`,
  `ClassSamplesService` = storage; soft removal): a text the student wrote in front of the
  teacher, entered as it is. `PossibleAiService.measureSample()` measures it as a report
  (`sample.runs` = 3 runs, the middle one kept — one run of a short text wobbles) and
  `sampleFor()` hands the newest measured one, not older than `sample.maxAgeDays` (120), to
  `buildProfile(history, level, sample)`: it counts as `sample.weight` reports in the style
  and the typical errors, its words are "used before", and there is a profile from the first
  report (two groups of three). The error rate of the sample is **not** mixed into the usual
  of the reports (class writing is shorter and under stress; a floor under the usual made an
  unchanged report read as a drop). The one comparison is the strong signal of the spec:
  sample ≥ `sample.minErrors` per 100 and a very clean report → `trigger: 'sample'`, ranks
  with two groups, fixed reason (`sampleReason`). It is not switched off by an earlier "false
  alarm" on a clean card, but it is by one on a card made with this very sample
  (`aiDecisions().sampleCleared`, until a newer sample). A fresh sample switches the
  `clean-profile` check off (it is the check). `clean-profile` and `sample` give one card a
  week per student, decided or not (`aiDecisions().raised`). Taking a sample back closes the
  open `sample` cards made with it (`dismissSampleCards`). `details.possibleAi.sample`
  records what was compared; the flag view carries `classSample` (text, numbers) for the card.
  API (`AdminSamplesController`, owner and the group's teachers): `GET/POST
  /admin/students/:id/samples`, `POST /admin/samples/:id/measure`, `DELETE
  /admin/samples/:id`, `GET /admin/samples/needed` — who should write one first
  (`sampleNeed()`: a confirmed card, always clean, an expired sample, too few reports; batch
  queries `ReportsService.recentMetrics`, `FlagsService.aiCardsOf`). **A photo of the sheet**
  (version 2 of the spec): `POST /admin/students/:id/samples/transcribe { image, mediaType }`
  → `SampleTranscriptService` (skill `sample_transcript`, model `AI_MODEL_TRANSCRIBE`, default
  the authenticity one) reads the handwriting word for word, mistakes kept, an unreadable
  word as `[?]`; nothing is saved and the image is never kept — the teacher checks the text
  against the sheet and saves it (the dashboard refuses while `[?]` is left). The route takes
  a 6 MB JSON body (`common/body-limits.ts`: the parser is wrapped, because Nest skips its
  own JSON parser when it finds one named `jsonParser`); `image` is never logged; refused
  with `AI_MODE=claude-cli` (that adapter passes text only). No eval case: `ai-eval` is
  text-only. Dashboard: the "Class sample" card on the student page (paste or "Read a
  photo"), the "Class samples" page, the "Compared with the class sample" line in the card.
  On the replay with the teacher's own class text the student gets a card in each of the two
  weeks he handed in clean reports and none in the nine later honest ones. Not built: writing
  the sample in the Mini App. What a sample still cannot catch: a made-up word list, a
  report under 40 words.
- **Owner settings:** five of the thresholds are in `EDITABLE_SETTINGS` (Settings screen of
  the dashboard, with ranges): `ai.possibleAi.weeklyLimit`, `aboveLevelWords`,
  `style.minMarkers`, `errors.minDrop`, `clean.maxErrors`. The rest stay in code. A change
  applies to reports handed in after it; existing cards are not recomputed.
- **Weekly limit:** `ai.possibleAi.weeklyLimit` (8) cards a week for the school.
  `FlagsService.overLimitIds()` keeps decided cards in place and gives the free places to NEW
  cards by `weight` (groups first, then how far each sign went); the rest are served with
  `overLimit: true` and shown folded; the overview counter, the per-student badges
  (`countNewByStudent`) and the Monday summary skip them.
- **Backfill:** `GET /admin/reports/unmeasured`, `POST /admin/reports/remeasure` (owner) —
  measures older reports the v3 way in the background, no cards for old reports.
- **Offline replay** on a real export: a script kept outside the repository (students' texts),
  run through `AI_MODE=claude-cli`.
- **No report** (§4) is a table, not cards: `GET /admin/no-report?week=this|last`
  (`AdminNoReportController`) lists who did not meet the norm — last week is final from Monday
  00:00, the running week lists who is already behind by the closed windows — with
  `presentations` marks (`PresentationsService`: `POST /admin/students/:id/presentations
  { action: assign | done, date? }`, `DELETE /admin/presentations/:id` to take a mark back).
  Bookkeeping only: nothing is sent to students or parents.
- **Weekly norm mid-week** (§5): the dashboard's rates for the running week are "on track by
  the closed windows" — `closedSlots()`, `normDue()`, `shareMeeting()` in `norms/week.ts`,
  `ReportsService.countsByWeek(ids, weeks, maxSlot)`; responses carry `windows` /
  `windowsClosed` and the UI shows a dash before the first window closes.
- **Typing tracker** (soft mode): the Mini App sends counters with the text
  (`domain/reports/input-stats.ts` → `reports.input_stats`: typed / pasted / chunk characters,
  typing time, deletions; never keys or text). `inputView()` adds the inserted share and the
  speed; shown as one line in the report window and in a card, never a flag by itself.
  `input.blockPaste` (owner setting, off) makes the Mini App refuse pastes and one-shot
  insertions of `input.chunkChars` or more (keyboard clipboard, dictation).
- **Staff names:** `staff_names` keeps the Telegram name of a teacher detected from a group
  admin title (`AccessService.rememberName` — on refresh of the admin list, on a message to
  the bot, on a Mini App sign-in), so the dashboard shows a name instead of `id N`.
- Words typed on the confirmation screen ("add more") go through `report_words` together with
  the report (`ReportIntakeService.polishTyped`): dictionary form, contextual translation,
  the sentence — they used to be saved as typed.

### Cards (`domain/cards`)

- `CardsService` holds the customer's rules in one place: `queue()` = due LEARNING words ordered
  overdue → priority HIGH → due, with `capStage3()` keeping at most `cards.maxStage3InRow`
  stage-3 cards in a row; `next()` resumes the open attempt or shows the queue head (words
  skipped today are left out); `answer()` checks stages 1–2 against `prompt.acceptedAnswers`
  (word, lemma, lexicon forms, via `normalizeAnswer`) and stage 3 through `SentenceCheckService`
  (one forced tool `sentence_verdict`, `AiPurpose.SENTENCE_CHECK`; an outage counts as correct);
  `apply()` moves the stage after `correctToAdvance`, marks LEARNED after `stage3ToLearned` on
  stage 3, schedules `intervalsDays` by `correctTotal`, a mistake or "не помню" = tomorrow with
  stage and intervals kept. `today()` counts answered attempts since local midnight — the daily
  norm; extra cards after the norm are plain answers (the Mini App shows them as an extra series).
- A `CardAttempt` is created when the card is shown (`channel MINI_APP`, `prompt` stored so the
  answer is checked against what was actually displayed) and completed by answer, give-up or skip.
  Stage-2 material comes from `word_lexicon.gapSentences`, else the example with the word masked,
  else the card falls back to translation → word. `/me/cards` (state; `queue` is counts only —
  the words would be the answers of the next cards), `GET /me/cards/queue` (the queue screen:
  card order, the translation on stages 1–2 and the word on stage 3, so the student manages
  priority without a cheat sheet; customer decision 25.10.2026), `POST /me/cards/next`,
  `/:attemptId/answer | give-up | skip`.

### Vocabulary (`domain/words`)

- `normalize.ts`: `lemmaOf()` is the dedupe key (lower case, no punctuation, no leading "to "),
  `parseWordList()` reads free text / files ("word — translation", commas, numbering, several
  pairs glued on one line are split — W3), `extractWordList()` finds the explicit list inside a
  report.
- `WordsService.addWords()` never duplicates (checks lemma and lower(word)), returns
  `{ added, existing, learned }`; manual, import and teacher-list words get `priority: HIGH`.
  **W5 (teacher 02.11.2026):** `WordStatus.REMOVED` = deleted by the teacher
  (`DELETE /admin/students/:id/words/:wordId`) or the student (`DELETE /me/words/:id`) —
  `WordsService.remove()`; the row stays (no physical deletion), search / summary / counts /
  export / `ownedLemmas` skip it, and `addWords()` revives it as a fresh LEARNING word on a
  re-add. **D9:** `GET /admin/students/:id/words/export?format=csv|txt` returns the whole
  dictionary of any visible student, archived included (same body as the Mini App export).
  The teacher also corrects a word in place — `PATCH /admin/students/:id/words/:wordId
  { word?, translation? }` → `WordsService.edit()`: a new spelling gets a new lemma (example
  and CEFR of the old one dropped, the lexicon applied and `enrichLater` called), a spelling
  the student already has is refused with ALREADY_EXISTS.
- `WordImportsService`: more than `words.bulkImportConfirmThreshold` words → PENDING preview,
  confirmed by the `wimport:ok:<id>` / `wimport:no:<id>` callbacks in the bot; expires after
  `importPreviewTtlHours`. File uploads (`infra/bot/utils/word-file.ts`, `xlsx` for spreadsheets)
  go through the same preview.
- `EnrichmentService` (`domain/ai`) fills `word_lexicon` once per lemma with one forced-tool
  call per batch of 25 (`AiPurpose.ENRICH_WORDS`), then `applyLexicon()` copies translation /
  example / CEFR into word rows that lack them. Small adds enrich synchronously so the reply can
  show translations; bulk and report words use `enrichLater()`. `LexiconService.upsert()` writes
  one row per statement and drops duplicate lemmas (the model may repeat one; a multi-row upsert
  then fails whole). `enrichMissing()` (`POST /admin/words/enrich-missing`, count via
  `GET /admin/words/lexicon-gaps`) catches up on words whose lemma never reached the lexicon.
- `WordListsService`: teacher lists (`word_lists`, `word_list_items`, `word_list_dismissals`);
  `recommendedFor(student)` = items of active lists for the student's groups / level / everyone,
  minus owned lemmas, minus dismissed. Accepting adds with `source: TEACHER`, `sourceListId`.
- A tool may return `document` (filename + content); the bot sends it after the text reply.

### Reminders and the weekly summary (`domain/notify`, `infra/scheduler`)

- `ReminderPlannerService.runCards()` / `runReports()` pick who gets a DM: active students only,
  norm not met, not reminded today on any channel (`RemindersService`, the AI's woven reminder
  counts), not in calm mode (`dialogState.tiredUntil`), not `dmBlocked`; each send is logged
  `SCHEDULED` so re-runs are idempotent. Reports go out on `reminders.reportDays` (Tue, Thu, Sun).
  `RemindersCron` ticks every minute and fires each run once per local day within two hours after
  `reminders.cardsTime` / `reportsTime` (owner settings, read at run time).
- `WeeklySummaryService.build()` = last week's rates with deltas, health, per-group rates, the
  no-shows, top readers; `run()` raises `NORM_MISSED_WEEK` once per student and week (reason
  carries the week label) and sends the owner the whole school, each teacher their groups.
  `WeeklySummaryCron` runs Monday 09:00; `POST /admin/reminders/run`, `GET/POST
  /admin/weekly-summary[/run]` do the same on demand (owner; preview for staff).
- `NotifierPort.sendToUser(id, text, { openApp })` attaches the Mini App button when `WEBAPP_URL`
  is set. Texts live in `domain/notify/messages.ts`.
- **`norms.startsOn`** (owner setting, YYYY-MM-DD, default the Monday after the move to
  ThinkRead): the school counts from this local day. Before it `silentDays()` reports 0 (health is
  green for the migrated students), `WeeklySummaryService.run()` skips a week that ends earlier
  (no `NORM_MISSED_WEEK`, nothing sent) and both reminder runs stay quiet (`normsStarted()` in
  `norms/week.ts`). Empty = from the beginning.

### Teacher's AI (`domain/ai/teacher-chat.service.ts`)

- `StudentFactsService.collect()` computes everything the model may say: norms per week, reports
  of the period, vocabulary counts, stuck words, flags — the model only explains.
  `TeacherChatService.ask()` (`AiPurpose.TEACHER_CHAT`, forced tool `teacher_reply {text, draft}`)
  answers `POST /admin/students/:id/chat`; `parentReport()` (`AiPurpose.PARENT_REPORT`, tool
  `parent_report`) answers `POST /admin/students/:id/parent-report` for a month. Nothing is
  stored; the dashboard keeps the chat history in memory. Both are AI skills (`teacher_chat`,
  `parent_report`) with simulators for `AI_MODE=fake`.
- **School-wide AI** (`school-facts.service.ts`, `school-chat.service.ts`): `SchoolFactsService.collect()`
  builds the facts of the whole school (owner) or the caller's groups (teacher): per-week norm
  rates, health, new flags, per-student rows (reports per week, norms met, words), the no-shows
  and top readers of the current week — batch queries only, no report texts.
  `SchoolChatService.ask()` (`AiPurpose.SCHOOL_CHAT`, forced tool `school_reply {text}`) answers
  `POST /admin/chat` («кто отстаёт», «сравни группы», итоги недели); skill `school_chat` with a
  simulator. Usage is logged without a student.

### Student language (`domain/students/language.ts`)

- **Decision 25.10.2026: the product is English for everyone, no switch.** `DEFAULT_LANG = 'en'`;
  a new student is created with `language: EN`; the Mini App pins `FIXED_LANG = 'en'` and hides
  both switches. The Russian texts, `students.language`, `PATCH /me/language` and the switches
  stay wired so the choice can be reopened by setting `DEFAULT_LANG` / `FIXED_LANG` back.
- `students.language` (`StudentLanguage` ru | en, CHECK) is the one switch for everything the
  student reads from the backend: `langOf(student)` = the stored value, else `DEFAULT_LANG`.
  `PATCH /me/language` (allowed while PENDING_NAME) changes it; `profileView.language` returns it.
- Per-language text objects live next to each other: `studentMessagesFor(lang)`
  (`students/messages.ts`), `cardMessagesFor(lang)` (`cards/messages.ts`: questions, placeholders,
  stage labels, feedback), `reminderMessagesFor(lang)` (`notify/messages.ts`). The bot's gate,
  the Mini App button caption (`NotifyOptions.lang`), the intake clarification question
  (`ReportIntakeService.question`), the stage-3 grammar hint (`feedback_language` in the
  sentence check's user turn) and the AI spot-check question (`question_language`) all follow
  `langOf(student)`. Staff texts, the weekly summary and the teacher's AI stay Russian. The bot
  profile texts are set for the default and for `en`.
- The Mini App keeps its own dictionaries (`src/i18n/`, ru and en complete); `LanguageSync`
  applies `profile.language` only when the switch is enabled.

### Migration from the old bot

`scripts/legacy-export.sql` (two JSON selects on the old database) + `pnpm ops:import-legacy`
load groups, students (`PENDING_NAME`, name prefilled) and `student_groups`;
`pnpm ops:announce --send` posts the move-over message in every active group with a
`?startapp` link that opens the Mini App in the group (needs a Main Mini App in @BotFather;
`--via-chat` falls back to `?start=app`). Steps and order: README «Migration from the old bot».

### Groups (D12)

`groups.display_title` is the owner's own name for a group (`PATCH /admin/groups/:chatId
{ title }`, empty = back to Telegram's); `groupTitle(g)` in `group.entity.ts` is the one place
that picks it over the chat title — every list, summary and AI fact goes through it, the
serializer also returns `telegramTitle` when they differ. `GET /admin/groups/:chatId` is the
group page (members with health and the week, pending registrations, norm rates of this and
last week, new flags); `POST /admin/groups/:chatId/chat` is the school AI narrowed to that
group's students. Teachers reach only their groups (`scope.assertGroup`).

### Groups join with the owner's approval

Anyone can add a public bot to a chat, so `GroupsService.upsert()` creates an unknown group
**inactive**; only active groups grant student access (`findAllActive` in the membership lookup)
and teacher access (`findActiveByTeacher`). The owner's DM carries the level buttons
(`approve()` = level + active) and «Не наша группа» (`deactivate()` + `leaveChat`). A known group
with a level comes back active when re-added. Decision 25.10.2026.

### Ports (domain ↔ Telegram)

Domain services never import telegraf. They depend on small interfaces —
`MEMBERSHIP_PORT` (`getMemberStatus`) and `NOTIFIER_PORT` (`sendToUser`) — implemented in
`infra/bot/ports/` and provided by the global `TelegramPortsModule`. Tests use fakes.

`BOT_LAUNCH=false` boots everything without polling (handlers registered, no `bot.launch()`).

The polling is started by `BotLauncherService` (`infra/bot/services`), not by nestjs-telegraf
(`launchOptions: false`): the module calls `bot.launch()` without awaiting it, so a rejection —
Telegram not answering `getMe` at boot, or "409 Conflict" while the old container still polls
during a deploy — was an unhandled one and killed the process with the REST API; on Railway
the new container then crashed in a loop and never passed the health check. The launcher
retries (3, 6, 9, 12, 15 s) and logs the reason without the error message (it carries the
request URL with the bot token); the HTTP server stays up meanwhile.

## Architecture

NestJS monolith with three layers:

```
src/
├── main.ts / app.module.ts
├── config/                  — env accessors (AppConfigService) + globalConfig (domain defaults)
├── common/                  — codes (ServiceCode, ErrorCode, ErrorLevel), AppError, db-checks, logger
├── domain/                  — business entities and services; must NOT import from infra/
│   ├── groups/              — Group, GroupLevel, listening methods
│   ├── students/            — Student, StudentGroup, statuses, DialogState
│   ├── reports/             — Report (reading / listening)
│   ├── words/               — Word, WordLexicon (shared enrichment cache), WordImport
│   ├── cards/               — CardAttempt
│   ├── flags/               — Flag, SpotCheck
│   ├── norms/               — week helpers, ReminderLog
│   ├── ai-log/              — AiMessage (dialog history), AiUsage (cost)
│   ├── membership/          — MembershipCheck
│   ├── admins/, settings/
└── infra/                   — adapters; depend on domain/, never the reverse
    ├── db/                  — TypeORM module + migrations
    ├── bot/                 — Telegram gateway (telegraf)
    └── teacher/             — teacher detection via group admin custom title
```

The Telegram Mini App and the dashboard live in the `thinkread-frontend` repository (see above).
Deploy: `Dockerfile` (migrations, then `start:prod`), `render.yaml` (Render Blueprint) or
`railway.json`; `GET /health` is the liveness probe.

### Rules

- `domain/` never imports `infra/`. Business logic lives in domain services; the AI tools, REST
  controllers and crons all call the same service methods.
- Errors: throw `AppError({ level, service, error })`. Code format `{level}{service}{error}`,
  e.g. `303255` = level 3, STUDENTS, NOT_A_GROUP_MEMBER. Register new domains in
  `service-codes.ts`, new errors in `error-codes.ts`.
- Enum-like varchar columns get a `@Check(name, enumCheck(column, Enum))` on the entity so the DB
  enforces the value set and `migration:generate` stays clean.
- jsonb defaults are written as `default: () => "'[]'"` (no `::jsonb` cast) — otherwise TypeORM
  reports schema drift.
- Timestamps in UTC; "today" / "this week" via `domain/norms/week.ts` in `Asia/Tashkent`.
- No physical deletion of students, words or reports — status changes only.
- User-facing text lives in `messages.ts` per module, in Russian and English (see Student language). Never log message text
  (students' reports are personal data).
- Strict TypeScript, no `any` without a justifying comment. Conventional Commits.

## Local run, agents and skills

`.claude/skills/` holds the repo's workflows for Claude Code: `local-run` (Postgres, migrations,
`pnpm dev:seed`, `pnpm dev:api` on the fake AI, `pnpm dev:token` for curl), `verify` (what CI
runs), `api-smoke` (live curl table for `/me/*` and `/admin/*`), `screens` (Playwright
screenshots of the Mini App) and `stage` (how to deliver a plan stage end to end).
`.claude/agents/`: `reviewer` (CLAUDE.md checklist on a diff), `api-tester` (boots the API and
runs the smoke), `screen-checker` (builds the Mini App and compares screens with the artboards).

## Commands

| Command | Purpose |
|---|---|
| `pnpm start:dev` | Run with hot reload |
| `pnpm build` | Compile (strict) |
| `pnpm lint` / `pnpm lint:check` | ESLint + Prettier (fix / check) |
| `pnpm test` | Jest |
| `pnpm verify` | lint:check + build + test (what CI runs for the backend) |
| `pnpm dev:api` | API only: `BOT_LAUNCH=false AI_MODE=fake nest start --watch` |
| `pnpm dev:seed [--reset]` | Demo data of the design artboards (groups, students, reports, words, list, flags) |
| `pnpm dev:token owner \| teacher <tgId> \| student <uuid>` | JWT for curl / Swagger |
| `pnpm migration:run` / `migration:revert` / `migration:show` | TypeORM migrations |
| `pnpm typeorm migration:generate src/infra/db/migrations/<Name>` | Generate a migration from entity changes |

Never use `synchronize: true`. CI runs lint, build, tests, applies/reverts/re-applies migrations and
fails on schema drift between entities and migrations.

### Migrations

- One baseline migration (`*-Baseline.ts`) creates the whole schema. Later changes are new
  migrations generated from entities.
- Things TypeORM cannot express (the `uuid-ossp` extension, the functional unique index
  `uq_words_student_word` on `(student_id, lower(word))`) are hand-written in the migration; the
  index is declared on the entity with `synchronize: false`.

### Local setup

```bash
cp .env.example .env   # fill BOT_TOKEN, ADMIN_TELEGRAM_ID
docker compose up --build   # postgres + bot + adminer (:8080)
# or without Docker: local Postgres, pnpm install, pnpm migration:run, pnpm start:dev
```
