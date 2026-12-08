import { Telegraf } from 'telegraf';
import { BotLauncherService, describeLaunchError, retryDelayMs } from './bot-launcher.service';

function conflict(): Error {
  return Object.assign(new Error('409: Conflict: terminated by other getUpdates request'), {
    response: {
      ok: false,
      error_code: 409,
      description: 'Conflict: terminated by other getUpdates request',
    },
  });
}

function timeout(): Error {
  return Object.assign(
    new Error('request to https://api.telegram.org/bot123456:SECRET-TOKEN/getMe failed, reason: '),
    { name: 'FetchError', type: 'system', errno: 'ETIMEDOUT', code: 'ETIMEDOUT' },
  );
}

function make(launch: jest.Mock, botLaunch = true): BotLauncherService {
  const svc = new BotLauncherService({ launch } as unknown as Telegraf, { botLaunch } as never);
  // No real waiting in tests.
  (svc as unknown as { sleep: (ms: number) => Promise<void> }).sleep = () => Promise.resolve();
  return svc;
}

describe('BotLauncherService', () => {
  it('a failed launch is tried again instead of taking the process down', async () => {
    // Boot of a deploy: Telegram does not answer, then the old instance still polls, then ok.
    const launch = jest
      .fn()
      .mockRejectedValueOnce(timeout())
      .mockRejectedValueOnce(conflict())
      .mockResolvedValueOnce(undefined);
    const svc = make(launch);
    const warn = jest.spyOn(svc['logger'], 'warn').mockImplementation(() => undefined);
    await expect(svc.run()).resolves.toBeUndefined();
    expect(launch).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledTimes(2);
    // The token in the request URL never reaches the log.
    expect(warn.mock.calls.flat().join(' ')).not.toContain('SECRET-TOKEN');
    expect(warn.mock.calls[0][0]).toContain('FetchError ETIMEDOUT');
    expect(warn.mock.calls[1][0]).toContain('Telegram 409');
  });

  it('BOT_LAUNCH=false starts no polling', () => {
    const launch = jest.fn();
    make(launch, false).onApplicationBootstrap();
    expect(launch).not.toHaveBeenCalled();
  });

  it('a shutdown ends the retries', async () => {
    const launch = jest.fn().mockRejectedValue(conflict());
    const svc = make(launch);
    jest.spyOn(svc['logger'], 'warn').mockImplementation(() => undefined);
    (svc as unknown as { sleep: () => Promise<void> }).sleep = async () => {
      svc.onApplicationShutdown();
    };
    await svc.run();
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('the delays grow to fifteen seconds and stay there', () => {
    expect([1, 2, 3, 4, 5, 6, 50].map(retryDelayMs)).toEqual([
      3000, 6000, 9000, 12000, 15000, 15000, 15000,
    ]);
  });

  it('describes an error without its message', () => {
    expect(describeLaunchError(timeout())).toBe('FetchError ETIMEDOUT');
    expect(describeLaunchError(conflict())).toBe(
      'Telegram 409: Conflict: terminated by other getUpdates request',
    );
    expect(describeLaunchError(new Error('anything with a token'))).toBe('Error');
    expect(describeLaunchError(null)).toBe('Error');
  });
});
