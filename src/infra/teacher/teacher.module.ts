import { Module } from '@nestjs/common';
import { AdminsModule } from '../../domain/admins/admins.module';
import { GroupsModule } from '../../domain/groups/groups.module';
import { TeacherResolverService } from './teacher-resolver.service';

@Module({
  imports: [GroupsModule, AdminsModule],
  providers: [TeacherResolverService],
  exports: [TeacherResolverService],
})
export class TeacherModule {}
