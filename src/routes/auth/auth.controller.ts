import {
  Controller,
  Body,
  Post,
  Res,
  Req,
  UseInterceptors,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response, Request } from 'express';
import { LoginDto } from './dtos/auth.dto';
import { AuthService } from './services/auth.service';
import { refreshTokenDto } from './dtos/token.dto';
import { ResponseInterceptor } from 'src/common/response/response.interceptor';
import {
  ResponseMessage,
  ResponseResultCode,
} from 'src/common/response/response.decorator';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { readCookie } from 'src/common/utils/cookie.util';
import { Public } from 'src/common/auth/public.decorator';
import {
  AUTH_THROTTLE_TTL_MS,
  LOGIN_THROTTLE_LIMIT,
} from './constants/auth.constant';
// recheck ของข้างใน func ทั้งหมด
// Login, refresh and revoke run without a valid access token.
@Public()
@Controller('auth')
@UseGuards(ThrottlerGuard)
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @Throttle({
    default: { limit: LOGIN_THROTTLE_LIMIT, ttl: AUTH_THROTTLE_TTL_MS },
  })
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('User login successful')
  async loginByPublicId(
    @Body() loginDto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const userLogin = await this.authService.loginByPublicId(loginDto);

    const accessTokenExpiresDt = new Date(
      userLogin.accessTokenExpiresDt,
    ).getTime();
    const refreshTokenExpiresDt = new Date(
      userLogin.refreshTokenExpiresDt,
    ).getTime();

    res.cookie('accessToken', userLogin.accessToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      maxAge: accessTokenExpiresDt - Date.now(), // 1 hour
    });

    res.cookie('refreshToken', userLogin.refreshToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      maxAge: refreshTokenExpiresDt - Date.now(), // 7 days
    });

    return userLogin;
  }

  @Post('refresh')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Create new access token successful')
  async getRefreshTokens(
    @Body() refreshTokenDto: refreshTokenDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token = await this.authService.createNewAccessToken(
      refreshTokenDto,
      readCookie(req, 'refreshToken'),
    );

    const accessTokenExpiresDt = new Date(token.accessTokenExpiresDt).getTime();
    const refreshTokenExpiresDt = new Date(
      token.refreshTokenExpiresDt,
    ).getTime();

    res.cookie('accessToken', token.accessToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      maxAge: accessTokenExpiresDt - Date.now(), // 1 hour
    });

    res.cookie('refreshToken', token.refreshToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      maxAge: refreshTokenExpiresDt - Date.now(), // 7 days
    });

    return token;
  }

  @Post('revoke')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('User logout successful')
  async authLogout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Works with an expired access token too, via the refresh token.
    const accessToken = readCookie(req, 'accessToken');
    const refreshToken = readCookie(req, 'refreshToken');
    if (!accessToken && !refreshToken) {
      throw new BusinessException('4012', 'No token provided');
    }
    await this.authService.revokeSession({ accessToken, refreshToken });

    res.clearCookie('accessToken');
    res.clearCookie('refreshToken');
  }
}
