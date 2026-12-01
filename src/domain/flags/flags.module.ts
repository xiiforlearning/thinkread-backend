import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Flag } from './flag.entity';
import { FlagsService } from './flags.service';
import { Presentation } from './presentation.entity';
import { PresentationsService } from './presentations.service';
import { SpotCheck } from './spot-check.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Flag, SpotCheck, Presentation])],
  providers: [FlagsService, PresentationsService],
  exports: [FlagsService, PresentationsService],
})
export class FlagsModule {}
