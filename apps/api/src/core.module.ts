import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PrismaService } from './prisma/prisma.service';
import { AccessService } from './common/access.service';
import { AuditService } from './common/audit.service';
import { CounterService } from './common/counter.service';
import { SettingsService } from './common/settings.service';
import { UserContextService } from './common/user-context.service';
import { NotificationsService } from './common/notifications.service';
import { EmailService } from './common/email.service';
import { QueueService } from './queue/queue.service';
import { StorageService } from './storage/storage.service';
import { RequiredDocsService } from './common/required-docs.service';
import { AuthTokensService } from './common/auth-tokens.service';
import { BillingService } from './common/billing.service';

const providers = [PrismaService, AccessService, AuditService, CounterService, SettingsService, UserContextService, NotificationsService, EmailService, QueueService, StorageService, RequiredDocsService, AuthTokensService, BillingService];

@Global()
@Module({
  imports: [JwtModule.register({
    global: true,
    secret: process.env.JWT_SECRET,
    signOptions: { expiresIn: Number(process.env.JWT_ACCESS_TTL ?? 900) },
  })],
  providers,
  exports: [...providers, JwtModule],
})
export class CoreModule {}
