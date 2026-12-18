import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { OrganizationsService } from '../organizations/organizations.service';

@Module({ controllers: [AuthController], providers: [AuthService, OrganizationsService], exports: [OrganizationsService] })
export class AuthModule {}
