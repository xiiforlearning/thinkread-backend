import { Module } from '@nestjs/common';
import { TelegrafModule } from 'nestjs-telegraf';
import { AppConfigModule } from '../../config/config.module';
import { AppConfigService } from '../../config/config.service';
import { AdminsModule } from '../../domain/admins/admins.module';
import { GroupsModule } from '../../domain/groups/groups.module';
import { RegistrationModule } from '../../domain/students/registration.module';
import { StudentsModule } from '../../domain/students/students.module';
import { TeacherModule } from '../teacher/teacher.module';
import { BotUpdate } from './bot.update';
import { TelegramPortsModule } from './ports/telegram-ports.module';
import { BotCommandsService } from './services/bot-commands.service';
import { BotInfoService } from './services/bot-info.service';
import { BotLauncherService } from './services/bot-launcher.service';

@Module({
  imports: [
    TelegrafModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        token: config.botToken,
        // Never launched by the module: its `bot.launch()` is not awaited, and a rejection
        // there (Telegram not answering, "409 Conflict" during a deploy) kills the process.
        // `BotLauncherService` starts the polling and retries it.
        launchOptions: false,
      }),
    }),
    TelegramPortsModule,
    GroupsModule,
    StudentsModule,
    RegistrationModule,
    AdminsModule,
    TeacherModule,
  ],
  providers: [BotInfoService, BotCommandsService, BotLauncherService, BotUpdate],
})
export class BotModule {}
