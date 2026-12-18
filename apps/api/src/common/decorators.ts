import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { AuthUser } from './auth.types';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const PERMS_KEY = 'perms';
/** Yêu cầu TẤT CẢ quyền liệt kê. Dùng RequireAnyPerm cho "một trong". */
export const RequirePerms = (...perms: string[]) => SetMetadata(PERMS_KEY, { all: perms });
export const RequireAnyPerm = (...perms: string[]) => SetMetadata(PERMS_KEY, { any: perms });
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user);
