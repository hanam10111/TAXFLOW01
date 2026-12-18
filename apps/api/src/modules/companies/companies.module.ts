import { Module } from '@nestjs/common';
import { CompaniesController } from './companies.controller';
import { CompaniesService } from './companies.service';
import { CompaniesExport } from './companies.export';
import { CompanyWorkspaceService } from './company-workspace.service';
import { CompanyArchiveService } from './company-archive.service';

@Module({ controllers: [CompaniesController], providers: [CompaniesService, CompaniesExport, CompanyWorkspaceService, CompanyArchiveService], exports: [CompaniesService, CompanyWorkspaceService] })
export class CompaniesModule {}
