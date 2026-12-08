import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Flag } from './flag.entity';
import { FlagsService } from './flags.service';
import { ClassSample } from './class-sample.entity';
import { ClassSamplesService } from './class-samples.service';
import { Presentation } from './presentation.entity';
import { PresentationsService } from './presentations.service';
import { SpotCheck } from './spot-check.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Flag, SpotCheck, Presentation, ClassSample])],
  providers: [FlagsService, PresentationsService, ClassSamplesService],
  exports: [FlagsService, PresentationsService, ClassSamplesService],
})
export class FlagsModule {}
