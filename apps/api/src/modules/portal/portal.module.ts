import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { PortalAccountsController, PortalAdminService, PortalStaffController } from './portal-admin';
import { PortalAuthController, PortalAuthService } from './portal-auth';
import { PortalNotify } from './portal-notify';
import { PortalGuard } from './portal.common';
import { PortalController } from './portal.controller';
import { PortalService } from './portal.service';

@Module({
  imports: [DocumentsModule],
  controllers: [PortalAuthController, PortalController, PortalAccountsController, PortalStaffController],
  providers: [PortalAuthService, PortalService, PortalAdminService, PortalNotify, PortalGuard],
})
export class PortalModule {}
