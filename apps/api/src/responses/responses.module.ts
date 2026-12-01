import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { AuthModule } from '../auth/auth.module';
import { TenantModule } from '../tenant/tenant.module';
import { ResponsesController } from './responses.controller';
import { ResponsesService } from './responses.service';

@Module({
  imports: [PrismaModule, TenantModule, AuthModule],
  controllers: [ResponsesController],
  providers: [ResponsesService, PrismaService],
  exports: [ResponsesService],
})
export class ResponsesModule {}
