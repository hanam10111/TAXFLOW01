import { Module } from '@nestjs/common';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { ClassifierService } from './classifier.service';
import { TaxPeriodsModule } from '../tax-periods/tax-periods.module';

@Module({ imports: [TaxPeriodsModule], controllers: [DocumentsController], providers: [DocumentsService, ClassifierService], exports: [DocumentsService, ClassifierService] })
export class DocumentsModule {}
