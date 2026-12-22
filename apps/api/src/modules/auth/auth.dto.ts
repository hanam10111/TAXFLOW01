import { Equals, IsEmail, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

/** ≥10 ký tự, có chữ và số, và không phải mật khẩu phổ biến (từ thông dụng + vài chữ số/ký hiệu cuối). */
export const PASSWORD_RULE = /^(?!(?:password|passw0rd|qwerty|qwertyuiop|admin|administrator|welcome|letmein|taxflow|iloveyou|vietnam|abcdefgh|abcdef|abc|123456|1234567890|0123456789)[0-9!@#$%^&*._-]*$)(?=.*[A-Za-z])(?=.*\d).{10,128}$/i;
export const PASSWORD_MSG = 'Mật khẩu tối thiểu 10 ký tự, gồm cả chữ và số, không dùng mật khẩu quá phổ biến (ví dụ password1234).';

export class LoginDto {
  @IsEmail({}, { message: 'Email không đúng định dạng.' }) email: string;
  @IsString() @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu.' }) @MaxLength(128) password: string;
  /** Mã 6 số từ ứng dụng xác thực hoặc mã khôi phục (chỉ cần khi tài khoản đã bật 2FA). */
  @IsOptional() @IsString() @MaxLength(20) otp?: string;
  /** Khi một email có tài khoản ở nhiều tổ chức: chọn tổ chức muốn vào. */
  @IsOptional() @IsUUID() organizationId?: string;
}
export class TwoFactorCodeDto { @IsString() @MaxLength(20) code: string; }
export class TwoFactorDisableDto { @IsString() @MaxLength(128) password: string; @IsString() @MaxLength(20) code: string; }
export class ChangePasswordDto {
  @IsString() currentPassword: string;
  @Matches(PASSWORD_RULE, { message: PASSWORD_MSG }) newPassword: string;
}
export class SetupDto {
  @IsString() @MinLength(2, { message: 'Tên tổ chức quá ngắn.' }) @MaxLength(200) organizationName: string;
  @IsString() @MinLength(2) @MaxLength(200) fullName: string;
  @IsEmail({}, { message: 'Email không đúng định dạng.' }) email: string;
  @Matches(PASSWORD_RULE, { message: PASSWORD_MSG }) password: string;
  @IsOptional() @IsString() setupToken?: string;
}
export class PreferencesDto {
  @IsObject() preferences: Record<string, any>;
}

export class RegisterDto {
  @IsString() @MinLength(2, { message: 'Tên tổ chức quá ngắn.' }) @MaxLength(200) organizationName: string;
  @IsString() @MinLength(2) @MaxLength(200) fullName: string;
  @IsEmail({}, { message: 'Email không đúng định dạng.' }) email: string;
  @Matches(PASSWORD_RULE, { message: PASSWORD_MSG }) password: string;
  @Equals(true, { message: 'Bạn cần đồng ý Điều khoản sử dụng và Chính sách bảo mật để đăng ký.' }) acceptTerms: boolean;
}
export class EmailOnlyDto { @IsEmail({}, { message: 'Email không đúng định dạng.' }) email: string; }
export class TokenDto { @IsString() @MaxLength(200) token: string; }
export class ResetPasswordDto { @IsString() @MaxLength(200) token: string; @Matches(PASSWORD_RULE, { message: PASSWORD_MSG }) newPassword: string; }
export class AcceptInviteDto {
  @IsString() @MaxLength(200) token: string;
  @Matches(PASSWORD_RULE, { message: PASSWORD_MSG }) password: string;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(200) fullName?: string;
}
