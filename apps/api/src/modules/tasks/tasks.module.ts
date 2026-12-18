import { Module } from '@nestjs/common';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';
import { ChecklistsService } from './checklists.service';
import { CommentsService } from './comments.service';
import { WorkflowEngine } from './workflow-engine.service';

@Module({ controllers: [TasksController], providers: [TasksService, ChecklistsService, CommentsService, WorkflowEngine], exports: [TasksService, WorkflowEngine] })
export class TasksModule {}
