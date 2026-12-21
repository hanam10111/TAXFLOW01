import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { UserPermissionsController, UserPermissionsService } from './user-permissions';

@Module({ controllers: [UsersController, UserPermissionsController], providers: [UsersService, UserPermissionsService], exports: [UsersService] })
export class UsersModule {}
