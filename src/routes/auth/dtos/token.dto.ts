import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

/**
 * Both fields are optional: the refresh token is also read from the
 * httpOnly refreshToken cookie. accessToken is accepted for older clients
 * but no longer used, because refresh must work after it has expired.
 */
export class refreshTokenDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  accessToken?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  refreshToken?: string;
}
