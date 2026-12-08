import { Module } from '@nestjs/common';
import { TypeOrmModule, TypeOrmModuleOptions } from '@nestjs/typeorm';
import { join } from 'path';
import type { LoggerOptions } from 'typeorm';
import { AppConfigModule } from '../../config/config.module';
import { AppConfigService } from '../../config/config.service';
import { DbLogger } from './db-logger';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): TypeOrmModuleOptions => {
        const logging: LoggerOptions = config.isProduction
          ? ['error', 'warn']
          : ['error', 'warn', 'migration'];
        const common: Partial<TypeOrmModuleOptions> = {
          type: 'postgres',
          entities: [join(__dirname, '..', '..', '**', '*.entity.{ts,js}')],
          migrations: [join(__dirname, 'migrations', '*.{ts,js}')],
          migrationsRun: false,
          synchronize: false,
          logging,
          // Failed queries are logged without the parameter values (students' texts).
          logger: new DbLogger(logging),
        };

        if (config.databaseUrl) {
          return {
            ...common,
            url: config.databaseUrl,
            ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
          } as TypeOrmModuleOptions;
        }

        return {
          ...common,
          host: config.databaseHost,
          port: config.databasePort,
          username: config.databaseUser,
          password: config.databasePassword,
          database: config.databaseName,
          ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
        } as TypeOrmModuleOptions;
      },
    }),
  ],
})
export class DatabaseModule {}
