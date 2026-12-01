import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GroupsModule } from '../groups/groups.module';
import { AccessService } from './access.service';
import { Admin } from './admin.entity';
import { LoginCodesService } from './login-codes.service';
import { StaffName } from './staff-name.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Admin, StaffName]), GroupsModule],
  providers: [AccessService, LoginCodesService],
  exports: [AccessService, LoginCodesService],
})
export class AdminsModule {}
