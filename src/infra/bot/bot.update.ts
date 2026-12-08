import { Logger } from '@nestjs/common';
import { Action, Ctx, Next, On, Start, Update, Use } from 'nestjs-telegraf';
import { Context, Markup } from 'telegraf';
import { ErrorCode } from '../../common/codes';
import { AppError } from '../../common/errors';
import { AppConfigService } from '../../config/config.service';
import { AccessService } from '../../domain/admins/access.service';
import { LoginCodesService } from '../../domain/admins/login-codes.service';
import { loginCodeMessages } from '../../domain/admins/messages';
import { telegramName } from '../../domain/admins/staff-name.entity';
import { GroupsService } from '../../domain/groups/groups.service';
import { GROUP_LEVELS, GroupLevel } from '../../domain/groups/level';
import { LEVEL_LABELS, groupMessages } from '../../domain/groups/messages';
import { DEFAULT_LANG, Lang, langOf } from '../../domain/students/language';
import { studentMessagesFor } from '../../domain/students/messages';
import { RegistrationService } from '../../domain/students/registration.service';
import { StudentsService } from '../../domain/students/students.service';
import { TeacherResolverService } from '../teacher/teacher-resolver.service';

const LEVEL_ACTION = /^level:(-?\d+):([A-Z_]+)$/;
const REJECT_ACTION = /^group:reject:(-?\d+)$/;

type ActionContext = Context & { match: RegExpExecArray };

/**
 * The Telegram gateway. Since 01.10.2026 the student works only in the Mini
 * App: in private chat the bot answers every message with one line and an
 * "open the app" button, and sends reminders. Groups (membership, teachers)
 * and the owner's level prompt stay here.
 */
@Update()
export class BotUpdate {
  private readonly logger = new Logger(BotUpdate.name);

  constructor(
    private readonly groups: GroupsService,
    private readonly students: StudentsService,
    private readonly teacher: TeacherResolverService,
    private readonly access: AccessService,
    private readonly loginCodes: LoginCodesService,
    private readonly registration: RegistrationService,
    private readonly config: AppConfigService,
  ) {}

  @Use()
  async logEveryUpdate(@Ctx() ctx: Context, @Next() next: () => Promise<void>): Promise<void> {
    // Message text is never logged: students' reports are personal data.
    this.logger.log(
      `update type=${ctx.updateType} chat=${ctx.chat?.id ?? '-'}(${ctx.chat?.type ?? '-'}) from=${ctx.from?.id ?? '-'}`,
    );
    if (ctx.from && ctx.chat?.type === 'private') {
      await this.students.clearDmBlockedByTelegramId(ctx.from.id).catch((err: Error) => {
        this.logger.warn(`clearDmBlocked failed: ${err.message}`);
      });
    }
    return next();
  }

  // --- groups ---------------------------------------------------------------

  @On('my_chat_member')
  async onMyChatMember(@Ctx() ctx: Context): Promise<void> {
    const update = ctx.myChatMember;
    if (!update) return;

    const chat = update.chat;
    if (chat.type !== 'group' && chat.type !== 'supergroup') return;

    const newStatus = update.new_chat_member.status;
    const oldStatus = update.old_chat_member.status;

    if (newStatus === 'left' || newStatus === 'kicked') {
      this.logger.log(`Bot removed from group ${chat.id} (${oldStatus} → ${newStatus})`);
      await this.groups.deactivate(chat.id);
      return;
    }

    if (newStatus !== 'member' && newStatus !== 'administrator') return;
    if (oldStatus === 'member' || oldStatus === 'administrator') return;

    const title = 'title' in chat ? chat.title : 'Untitled';
    this.logger.log(`Bot added to group ${chat.id} "${title}" by user ${update.from.id}`);

    const group = await this.groups.upsert(chat.id, title);
    await this.teacher.refresh(chat.id).catch(() => undefined);

    // A group the owner approved before (it has a level) is back at once. Anyone can add a
    // public bot to a chat, so a new group waits, inactive, for the owner's level choice.
    if (group.level === null) {
      const who = update.from.username ? `@${update.from.username}` : `id ${update.from.id}`;
      await this.askOwnerForLevel(ctx, chat.id, title, who);
    }
  }

  private async askOwnerForLevel(
    ctx: Context,
    chatId: number,
    title: string,
    addedBy: string,
  ): Promise<void> {
    const keyboard = Markup.inlineKeyboard(
      [
        ...GROUP_LEVELS.map((level) =>
          Markup.button.callback(LEVEL_LABELS[level], `level:${chatId}:${level}`),
        ),
        Markup.button.callback(groupMessages.rejectButton, `group:reject:${chatId}`),
      ],
      { columns: 2 },
    );
    try {
      await ctx.telegram.sendMessage(
        this.access.ownerTelegramId,
        groupMessages.askLevel(title, addedBy),
        keyboard,
      );
    } catch (err) {
      // The owner must have started the bot in DM first — a warning, not an error.
      this.logger.warn(
        `Could not ask the owner for the level of ${chatId}: ${(err as Error).message}`,
      );
    }
  }

  @Action(LEVEL_ACTION)
  async onLevelChosen(@Ctx() ctx: ActionContext): Promise<void> {
    const chatId = Number(ctx.match[1]);
    const level = ctx.match[2] as GroupLevel;
    if (!GROUP_LEVELS.includes(level) || !ctx.from) {
      await ctx.answerCbQuery();
      return;
    }
    if (!(await this.access.isOwner(ctx.from.id))) {
      await ctx.answerCbQuery(groupMessages.notOwner, { show_alert: true });
      return;
    }
    const group = await this.groups.findById(chatId);
    if (!group) {
      await ctx.answerCbQuery(groupMessages.levelUnknownGroup, { show_alert: true });
      return;
    }

    await this.groups.approve(chatId, level);
    this.logger.log(`Group ${chatId} approved with level ${level} by ${ctx.from.id}`);
    await ctx.answerCbQuery();
    await ctx.editMessageText(groupMessages.levelSet(group.title, level)).catch(() => undefined);
  }

  @Action(REJECT_ACTION)
  async onGroupRejected(@Ctx() ctx: ActionContext): Promise<void> {
    const chatId = Number(ctx.match[1]);
    if (!ctx.from) {
      await ctx.answerCbQuery();
      return;
    }
    if (!(await this.access.isOwner(ctx.from.id))) {
      await ctx.answerCbQuery(groupMessages.notOwner, { show_alert: true });
      return;
    }
    const group = await this.groups.findById(chatId);
    if (!group) {
      await ctx.answerCbQuery(groupMessages.levelUnknownGroup, { show_alert: true });
      return;
    }
    await this.groups.deactivate(chatId);
    await ctx.telegram.leaveChat(chatId).catch((err: Error) => {
      this.logger.warn(`leaveChat(${chatId}) failed: ${err.message}`);
    });
    this.logger.log(`Group ${chatId} rejected by ${ctx.from.id}, bot left`);
    await ctx.answerCbQuery();
    await ctx.editMessageText(groupMessages.rejected(group.title)).catch(() => undefined);
  }

  // --- private chat: one door to the Mini App -------------------------------

  @Start()
  async onStart(@Ctx() ctx: Context): Promise<void> {
    return this.onMessage(ctx);
  }

  @On('message')
  async onMessage(@Ctx() ctx: Context): Promise<void> {
    if (ctx.chat?.type !== 'private' || !ctx.from || ctx.from.is_bot) return;

    const gate = await this.registration.gate({
      telegramUserId: ctx.from.id,
      username: ctx.from.username ?? null,
      languageCode: ctx.from.language_code ?? null,
    });
    if (gate.kind === 'reply' && gate.status === 'STAFF') {
      // Staff: any message is a request for the dashboard sign-in code.
      await this.access.rememberName(ctx.from.id, telegramName(ctx.from));
      await ctx.reply(await this.staffLoginCode(ctx.from.id));
      return;
    }
    const lang: Lang = gate.kind === 'student' ? langOf(gate.student) : DEFAULT_LANG;
    const text = gate.kind === 'reply' ? gate.text : studentMessagesFor(lang).openApp;
    const showButton = gate.kind === 'student' || gate.status === 'PENDING_NAME';
    await ctx.reply(text, showButton ? this.openAppKeyboard(lang) : undefined);
  }

  private async staffLoginCode(telegramUserId: number): Promise<string> {
    try {
      const { code } = await this.loginCodes.issue(telegramUserId);
      return loginCodeMessages.code(code, this.loginCodes.dashboardUrl());
    } catch (err) {
      if (err instanceof AppError && err.error === ErrorCode.TOO_MANY_REQUESTS)
        return loginCodeMessages.tooSoon;
      throw err;
    }
  }

  /** A web_app button when the Mini App URL is configured; nothing otherwise. */
  private openAppKeyboard(lang: Lang): ReturnType<typeof Markup.inlineKeyboard> | undefined {
    const url = this.config.webAppUrl;
    if (!url) return undefined;
    return Markup.inlineKeyboard([
      Markup.button.webApp(studentMessagesFor(lang).openAppButton, url),
    ]);
  }
}
