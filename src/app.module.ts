import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { PrismaModule } from './prisma/prisma.module';
import { UsersModule } from './users/users.module';
import { WorkspacesModule } from './workspaces/workspaces.module';
import { MembersModule } from './members/members.module';
import { ApiKeysModule } from './api-keys/api-keys.module';
import { PublicApiModule } from './public-api/public-api.module';
import { WalletModule } from './wallet/wallet.module';
import { TopupsModule } from './topups/topups.module';
import { OrdersInvoicesModule } from './orders/orders-invoices.module';
import { OaConnectionsModule } from './oa/oa-connections.module';
import { TemplatesModule } from './templates/templates.module';
import { MessagingModule } from './messaging/messaging.module';
import { AdminModule } from './admin/admin.module';
import { AuditLogModule } from './audit-log/audit-log.module';
import { MoneyAccountsModule } from './money-accounts/money-accounts.module';
import { SystemConfigModule } from './system-config/system-config.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { TemplateLibraryModule } from './template-library/template-library.module';
import { FeedbackModule } from './feedback/feedback.module';
import pay2sConfig from './config/pay2s.config';
import zaloConfig from './config/zalo.config';
import emailConfig from './config/email.config';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [pay2sConfig, zaloConfig, emailConfig],
    }),
    PrismaModule,
    SystemConfigModule,
    AuditLogModule,
    AuthModule,
    UsersModule,
    WorkspacesModule,
    MembersModule,
    ApiKeysModule,
    PublicApiModule,
    WalletModule,
    TopupsModule,
    OrdersInvoicesModule,
    OaConnectionsModule,
    TemplatesModule,
    MessagingModule,
    CampaignsModule,
    AdminModule,
    MoneyAccountsModule,
    AnalyticsModule,
    SubscriptionsModule,
    TemplateLibraryModule,
    FeedbackModule,
  ],
  controllers: [AppController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
  ],
})
export class AppModule {}
