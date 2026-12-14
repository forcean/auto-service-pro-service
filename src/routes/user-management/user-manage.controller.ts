import {
  Controller,
  Headers,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Get, Body, Post, Req, Param, Query, Patch } from '@nestjs/common';
import type { Request } from 'express';
import {
  registerDto,
  getUserWithPaginationDto,
  updateUserDto,
  updateUserStatusDto,
  resetPasswordDto,
  changeOwnPasswordDto,
} from './dtos/user-manage.dto';
import { UserManageService } from './services/user-manage.service';
import { PaginationQuery } from 'src/common/dto/pagination.dto';
import { ResponseInterceptor } from 'src/common/response/response.interceptor';
import {
  ResponseMessage,
  ResponseResultCode,
} from 'src/common/response/response.decorator';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { PermissionsGuard } from 'src/common/permission/permission.guard';
import { Permissions } from 'src/common/permission/permission.decorator';
import { ParseObjectIdPipe } from 'src/common/pipes/parse-object-id.pipe';
import { readCookie } from 'src/common/utils/cookie.util';

@Controller('users')
export class UserManageController {
  constructor(private readonly userManageService: UserManageService) {}

  @Post('corps/register')
  @UseGuards(PermissionsGuard)
  @Permissions('create:user')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Create user successful')
  async register(
    @Body() registerDto: registerDto,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    await this.userManageService.register(registerDto, authUser);
  }

  @Post('corps/register/owner')
  @UseGuards(PermissionsGuard)
  @Permissions('create:owner-user')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Create owner user successful')
  async registerBy(
    @Body() registerDto: registerDto,
    @Headers('x-private-key') privateKey: string,
  ) {
    await this.userManageService.createSysOwner(registerDto, privateKey);
  }

  @Post('corps/:userId')
  @UseGuards(PermissionsGuard)
  @Permissions('delete:user-account')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Deactivate user access successful')
  async delUserByPublicId(
    @Param('userId') id: string,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    await this.userManageService.delUserByPublicId(id, authUser);
  }

  @Patch('corps/:userId/status')
  @UseGuards(PermissionsGuard)
  @Permissions('delete:user-account')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Update user access status successful')
  async updateUserStatus(
    @Param('userId') userId: string,
    @Body() dto: updateUserStatusDto,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) throw new BusinessException('4013', 'No auth user found');
    await this.userManageService.setUserActiveStatus(
      userId,
      dto.activeFlag,
      authUser,
    );
  }

  @Get('getListUsers')
  @UseGuards(PermissionsGuard)
  @Permissions('view:list-users')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get list user successful')
  async getUserByManagerId(
    @Req() { authUser }: Request,
    @Query() param: getUserWithPaginationDto,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    return await this.userManageService.getUsersWithPagination(
      authUser.role,
      param,
    );
  }

  @Get('profile')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get current user profile successful')
  async getCurrentUserProfile(@Req() { authUser }: Request) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    return await this.userManageService.getCurrentUserProfile(authUser);
  }

  @Patch(':id/update')
  @UseGuards(PermissionsGuard)
  @Permissions('update:user')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Update user successful')
  async updateUserByUserId(
    @Req() { authUser }: Request,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() updateData: updateUserDto,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    await this.userManageService.updateUserByUserId(
      updateData,
      authUser.publicId,
      id,
      authUser,
    );
  }

  @Get(':id/detail')
  @UseGuards(PermissionsGuard)
  @Permissions('view:user')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get user detail successful')
  async getUserById(@Param('id', ParseObjectIdPipe) id: string) {
    return await this.userManageService.getUserById(id);
  }

  @Patch('corps/:userId/resetPassword')
  @UseGuards(PermissionsGuard)
  @Permissions('reset:user-password')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Reset password successful')
  async resetPassword(
    @Req() { authUser }: Request,
    @Param('userId', ParseObjectIdPipe) userId: string,
    @Body() dto: resetPasswordDto,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    await this.userManageService.resetPassword(
      userId,
      dto.painTextPassword,
      authUser,
    );
  }

  /** Any signed-in user; no permission needed to change one's own password. */
  @Patch('profile/password')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Change password successful')
  async changeOwnPassword(
    @Req() req: Request,
    @Body() dto: changeOwnPasswordDto,
  ): Promise<void> {
    if (!req.authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    await this.userManageService.changeOwnPassword(
      req.authUser,
      dto,
      readCookie(req, 'accessToken'),
    );
  }

  @Patch('update/userPermissions')
  @UseGuards(PermissionsGuard)
  @Permissions('update:user-permissions')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Update user permissions successful')
  async updateUserPermission(@Req() { authUser }: Request) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    await this.userManageService.updateUserPermissions(authUser);
  }

  @Get('permissions')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get user permissions successful')
  getUserPermissions(@Req() { authUser }: Request) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    return this.userManageService.getUserPermissions(authUser);
  }
}
