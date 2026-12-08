import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { InjectBot } from 'nestjs-telegraf';
import { Telegraf } from 'telegraf';
import { AppConfigService } from '../../../config/config.service';

/** Seconds to wait before the next try: 3, 6, 9, 12, then 15 for good. */
export function retryDelayMs(attempt: number): number {
  return Math.min(15_000, 3_000 * Math.max(1, attempt));
}

/** A run this long was a working one: the next failure starts the delays from the beginning. */
const HEALTHY_RUN_MS = 60_000;

/**
 * Why the polling stopped, safe to log. Never the error's own message: a network error from
 * the Telegram client carries the request URL, and the URL carries the bot token.
 */
export function describeLaunchError(err: unknown): string {
  const e = err as {
    name?: unknown;
    code?: unknown;
    response?: { error_code?: unknown; description?: unknown };
  } | null;
  const api = e?.response;
  if (api && typeof api.error_code === 'number')
    return `Telegram ${api.error_code}: ${String(api.description ?? '').slice(0, 160)}`;
  const code = typeof e?.code === 'string' ? e.code : '';
  const name = typeof e?.name === 'string' ? e.name : 'Error';
  return code ? `${name} ${code}` : name;
}

/**
 * Starts the long polling and keeps it running. nestjs-telegraf calls `bot.launch()` without
 * waiting for it, so a rejection there is an unhandled one and takes the whole process down —
 * the REST API with it. Two ordinary events reject it: Telegram not answering `getMe` at boot,
 * and "409 Conflict" while another instance still polls, which is every deploy (the old
 * container runs until the new one is healthy). The new container then crashed in a loop and
 * never passed the health check.
 *
 * Here the launch is ours: `TelegrafModule` gets `launchOptions: false`, a failed launch is
 * logged and tried again after a short delay, and the HTTP server stays up meanwhile. Updates
 * wait at Telegram, so nothing a student sent is lost while the instances change over.
 */
@Injectable()
export class BotLauncherService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(BotLauncherService.name);
  private stopped = false;
  private wake: (() => void) | null = null;

  constructor(
    @InjectBot() private readonly bot: Telegraf,
    private readonly config: AppConfigService,
  ) {}

  onApplicationBootstrap(): void {
    // `BOT_LAUNCH=false`: handlers are registered, no polling (API-only runs, CI).
    if (!this.config.botLaunch) return;
    void this.run();
  }

  onApplicationShutdown(): void {
    this.stopped = true;
    this.wake?.();
  }

  /** Resolves when the polling was stopped on purpose (shutdown); never rejects. */
  async run(): Promise<void> {
    let attempt = 0;
    while (!this.stopped) {
      const startedAt = Date.now();
      try {
        // Resolves only when the polling ends by `bot.stop()`.
        await this.bot.launch();
        return;
      } catch (err) {
        if (this.stopped) return;
        attempt = Date.now() - startedAt >= HEALTHY_RUN_MS ? 1 : attempt + 1;
        const delay = retryDelayMs(attempt);
        this.logger.warn(
          `Telegram polling is not running (${describeLaunchError(err)}); next try in ${delay / 1000}s`,
        );
        await this.sleep(delay);
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      // Shutdown must not wait out the delay.
      this.wake = done;
      function done(): void {
        clearTimeout(timer);
        resolve();
      }
    });
  }
}
