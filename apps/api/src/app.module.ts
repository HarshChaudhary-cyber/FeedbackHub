import { Module } from '@nestjs/common';
import { HealthModule } from './health/health.module';
import { PrismaModule } from './prisma/prisma.module';
import { EmailModule } from './email/email.module';
import { AuthModule } from './auth/auth.module';
import { CompaniesModule } from './companies/companies.module';
import { TenantModule } from './tenant/tenant.module';
import { FormsModule } from './forms/forms.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { ResponsesModule } from './responses/responses.module';

@Module({
  imports: [
    PrismaModule,
    EmailModule,
    AuthModule,
    CompaniesModule,
    TenantModule,
    FormsModule,
    AnalyticsModule,
    ResponsesModule,
    HealthModule,
  ],
})
export class AppModule {}
