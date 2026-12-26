import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { CoreModule } from './core.module';
import { AuthGuard, PermissionsGuard } from './common/guards';
import { AuthModule } from './modules/auth/auth.module';
import { HealthController, MetricsController } from './health.controller';
import { UsersModule } from './modules/users/users.module';
import { InvitationsModule } from './modules/users/invitations.module';
import { PlatformAdminModule } from './modules/platform-admin/platform-admin.module';
import { RolesModule } from './modules/roles/roles.module';
import { TeamsModule } from './modules/teams/teams.module';
import { DepartmentsModule } from './modules/departments/departments.module';
import { ObligationsModule } from './modules/obligations/obligations.module';
import { SystemInfoModule } from './modules/system-info/system-info.module';
import { CompaniesModule } from './modules/companies/companies.module';
import { TaxPeriodsModule } from './modules/tax-periods/tax-periods.module';
import { TagsModule } from './modules/tags/tags.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { TemplatesModule } from './modules/templates/templates.module';
import { DeadlinesModule } from './modules/deadlines/deadlines.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { SchedulerModule } from './modules/scheduler/scheduler.module';
import { AutomationModule } from './modules/automation/automation.module';
import { WorkflowsModule } from './modules/workflows/workflows.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { PlatformModule } from './modules/platform/platform.module';
import { ImportsModule } from './modules/imports/imports.module';
import { BackupModule } from './modules/backup/backup.module';
import { ToolsModule } from './modules/tools/tools.module';
import { AiModule } from './modules/ai/ai.module';
import { AssistantModule } from './modules/assistant/assistant.module';
import { ReportSchedulesModule } from './modules/report-schedules/report-schedules.module';
import { SupportModule } from './modules/support/support.module';
import { BillingModule } from './modules/billing/billing.module';
import { OrgPurgeModule } from './modules/platform-admin/org-purge';
import { LegalModule } from './modules/legal/legal.module';
import { PortalModule } from './modules/portal/portal.module';
import { LaunchReadinessModule } from './modules/platform-admin/launch-readiness';
import { PlatformOpsModule } from './modules/platform-admin/platform-ops';

@Module({
  imports: [
    EventEmitterModule.forRoot({ wildcard: false, maxListeners: 50 }),
    ThrottlerModule.forRoot({ throttlers: [{ name: 'default', ttl: 60_000, limit: 600 }], skipIf: () => process.env.THROTTLE_DISABLED === '1' }),
    CoreModule,
    AuthModule, UsersModule, InvitationsModule, PlatformAdminModule, RolesModule, TeamsModule, DepartmentsModule, ObligationsModule, SystemInfoModule, CompaniesModule, TaxPeriodsModule, TagsModule, TasksModule, DocumentsModule, TemplatesModule, DeadlinesModule, NotificationsModule, SchedulerModule, AutomationModule, WorkflowsModule, DashboardModule, PlatformModule, ImportsModule, BackupModule, ToolsModule, AiModule, AssistantModule, SupportModule, BillingModule, ReportSchedulesModule, PlatformOpsModule, LegalModule, LaunchReadinessModule, OrgPurgeModule, PortalModule,
  ],
  controllers: [HealthController, MetricsController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule {}
