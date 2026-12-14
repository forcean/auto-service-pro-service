import { Injectable, Inject, Logger } from '@nestjs/common';
import { UsersRepository } from 'src/repository/users/users.repository';
import { registerDto, updateUserDto } from '../dtos/user-manage.dto';
import * as bcrypt from 'bcrypt';
import { PoliciesRepository } from 'src/repository/permissions/policies.repository';
import { getUserWithPaginationDto } from '../dtos/user-manage.dto';
import { PaginationQuery } from 'src/common/dto/pagination.dto';
import { getPagination } from 'src/common/utils/pagination.util';
import { AuthUser } from 'src/types/user.type';
import { BusinessException } from 'src/common/exceptions/business.exception';
import {
  IGetUser,
  IGetUserWithPagination,
} from '../interfaces/user-management.interface';
import { EUserRole } from 'src/common/dto/roles.enum';

/** Accounts that only a system owner may create, change, reset or deactivate. */
const OWNER_MANAGED_ROLES: ReadonlySet<string> = new Set([
  EUserRole.SystemOwner,
  EUserRole.Admin,
]);

@Injectable()
export class UserManageService {
  private readonly logger = new Logger(UserManageService.name);

  constructor(
    @Inject(PoliciesRepository)
    private readonly policiesRepository: PoliciesRepository,
    @Inject(UsersRepository) private readonly usersRepository: UsersRepository,
  ) {}

  async register(registerDto: registerDto, authUser: AuthUser) {
    try {
      if (registerDto.role === EUserRole.SystemOwner) {
        throw new BusinessException(
          '4030',
          'System owner must use the dedicated creation flow',
        );
      }

      this.assertCanManageRole(authUser, registerDto.role);

      const isUserExist = await this.usersRepository.getUserByPublicId(
        registerDto.publicId,
      );
      if (isUserExist) {
        throw new BusinessException('4090', 'User already exists');
      }

      const hashedPassword = await bcrypt.hash(
        registerDto.painTextPassword,
        10,
      );

      const getPermissions = await this.policiesRepository.getPermissionsByRole(
        registerDto.role,
      );
      if (!getPermissions?.length) {
        throw new BusinessException(
          '4031',
          'Permission does not exist on role in policies',
        );
      }

      if (
        authUser.role == EUserRole.Admin ||
        authUser.role == EUserRole.SystemOwner
      ) {
        const createUser = await this.usersRepository.createUser(
          registerDto,
          hashedPassword,
          authUser.publicId,
          getPermissions,
        );
        if (!createUser) {
          throw new BusinessException('4011', 'Failed to create user');
        }
      } else {
        throw new BusinessException(
          '4030',
          'Only system owner or admin can create user',
        );
      }
    } catch (error) {
      this.logger.error(
        `Error creating user: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }
  }

  async createSysOwner(registerDto: registerDto, privateKey: string) {
    try {
      const isUserExist = await this.usersRepository.getUserByPublicId(
        registerDto.publicId,
      );
      if (isUserExist) {
        throw new BusinessException('4090', 'User already exists');
      }

      if (
        !process.env.SYS_OWNER_CREATE_KEY ||
        privateKey !== process.env.SYS_OWNER_CREATE_KEY
      ) {
        throw new BusinessException(
          '4032',
          'Invalid private key for sys owner creation',
        );
      }
      if (registerDto.role !== EUserRole.SystemOwner) {
        throw new BusinessException(
          '4001',
          'Dedicated flow creates system owners only',
        );
      }

      const getPermissions = await this.policiesRepository.getPermissionsByRole(
        registerDto.role,
      );
      if (!getPermissions?.length) {
        throw new BusinessException(
          '4031',
          'Permission does not exist on role in policies',
        );
      }

      const hashedPassword = await bcrypt.hash(
        registerDto.painTextPassword,
        10,
      );
      const createUserSysOwner = await this.usersRepository.createUserSysOwner(
        registerDto,
        hashedPassword,
        getPermissions,
      );
      if (!createUserSysOwner) {
        throw new BusinessException('4011', 'Failed to create user');
      }
    } catch (error) {
      this.logger.error(
        `Failed to create system owner: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }
  }

  async delUserByPublicId(userId: string, authUser: AuthUser) {
    await this.setUserActiveStatus(userId, false, authUser);
  }

  async setUserActiveStatus(
    userId: string,
    activeFlag: boolean,
    authUser: AuthUser,
  ) {
    if (
      authUser.role !== EUserRole.Admin &&
      authUser.role !== EUserRole.SystemOwner
    ) {
      throw new BusinessException(
        '4030',
        'Only system owner or admin can change user access status',
      );
    }
    const user = await this.usersRepository.getUserById(userId);
    if (!user) throw new BusinessException('4040', 'User does not exist');
    this.assertCanManageRole(authUser, user.role);
    if (
      user.role === EUserRole.SystemOwner &&
      !activeFlag &&
      (await this.usersRepository.countActiveSystemOwners()) <= 1
    ) {
      throw new BusinessException(
        '4001',
        'The last active system owner cannot be deactivated',
      );
    }
    const updated = await this.usersRepository.setActiveFlagById(
      userId,
      activeFlag,
      authUser.publicId,
    );
    if (!updated)
      throw new BusinessException(
        '4011',
        'Failed to update user access status',
      );
  }

  async getUsersWithPagination(
    role: string,
    param: getUserWithPaginationDto,
  ): Promise<IGetUserWithPagination> {
    try {
      if (
        role !== EUserRole.SystemOwner &&
        role !== EUserRole.Admin &&
        role !== EUserRole.Manager
      ) {
        throw new BusinessException(
          '4030',
          'Only admin or manager can get user list',
        );
      }

      const { page, limit, skip } = getPagination({
        page: param.page,
        limit: param.limit,
      });

      const result = await this.usersRepository.getUsersWithPaginated(param, {
        page,
        limit,
        skip,
      });
      const managerIds = result.data
        .map((user) => user.managerId)
        .filter((id) => id !== undefined && id !== null);
      const managerDetails =
        await this.usersRepository.getUsersByIds(managerIds);
      const managerMap = new Map(
        managerDetails.map((manager) => [
          manager._id.toString(),
          `${manager.firstname} ${manager.lastname}`,
        ]),
      );
      const mappedData = result.data.map((user) => ({
        ...user,
        managerName: user.managerId
          ? managerMap.get(user.managerId.toString())
          : null,
      }));

      return {
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
        users: mappedData.map((user) => ({
          id: user._id,
          publicId: user.publicId,
          firstname: user.firstname,
          lastname: user.lastname,
          email: user.email,
          phoneNumber: user.phoneNumber,
          role: user.role,
          managerName: user.managerName,
          activeFlag: user.activeFlag,
          lastAccessDt: user.lastAccessDt,
        })),
      };
    } catch (error) {
      this.logger.error(
        `Get user failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }
  }

  async updateUserByUserId(
    data: updateUserDto,
    updateBy: string,
    userId: string,
    authUser: AuthUser,
  ) {
    try {
      const isUserExist = await this.usersRepository.getUserById(userId);
      if (!isUserExist) {
        throw new BusinessException('4040', 'User does not exist');
      }

      const changesRoleOrManager =
        data.role !== undefined || data.managerId !== undefined;
      if (
        changesRoleOrManager &&
        authUser.role !== EUserRole.SystemOwner &&
        authUser.role !== EUserRole.Admin
      ) {
        throw new BusinessException(
          '4030',
          'Only system owner or admin can change role or manager',
        );
      }
      if (data.role === EUserRole.SystemOwner) {
        throw new BusinessException(
          '4030',
          'System owner role cannot be assigned through user update',
        );
      }
      this.assertCanUpdateUser(authUser, isUserExist, changesRoleOrManager);
      if (data.role) this.assertCanManageRole(authUser, data.role);

      let permissions: string[] | undefined;
      if (data.role) {
        const rolePermissions =
          await this.policiesRepository.getPermissionsByRole(data.role);
        if (!rolePermissions?.length) {
          throw new BusinessException(
            '4031',
            'Permission does not exist on role in policies',
          );
        }
        permissions = rolePermissions;
      }

      //มาเขียนเพิ่มเรื่องเช็คอีเมลว่าที่เปลี่ยนมีซ้ำกับคนอื่นไหมยกเว้นเขียนอันเดิมตัวเอง
      const updateUser = await this.usersRepository.updateUserByUserId(
        data,
        updateBy,
        userId,
        permissions,
      );
      if (!updateUser) {
        throw new BusinessException('4011', 'Failed to update user');
      }
    } catch (error) {
      this.logger.error(
        `Error updating user: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }
  }

  async getUserById(userId: string): Promise<IGetUser> {
    try {
      const user = await this.usersRepository.getUserById(userId);
      if (!user) {
        throw new BusinessException('4040', 'User does not exist');
      }
      return {
        id: user._id,
        publicId: user.publicId,
        email: user.email,
        phoneNumber: user.phoneNumber,
        firstname: user.firstname,
        lastname: user.lastname,
        activeFlag: user.activeFlag,
        createdDt: user.createdDt,
        createdBy: user.createdBy,
        lastLogin: user.lastAccessDt,
        role: user.role,
        managerId: user.managerId,
        updatedDt: user.updatedDt,
        updatedBy: user.updatedBy,
      };
    } catch (error) {
      this.logger.error(
        `Get user failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }
  }

  async getCurrentUserProfile(authUser: AuthUser): Promise<IGetUser> {
    try {
      const user = await this.usersRepository.getUserByPublicId(
        authUser.publicId,
      );
      if (!user) {
        throw new BusinessException('4040', 'User does not exist');
      }

      return {
        id: user._id,
        publicId: user.publicId,
        email: user.email,
        phoneNumber: user.phoneNumber,
        firstname: user.firstname,
        lastname: user.lastname,
        activeFlag: user.activeFlag,
        createdDt: user.createdDt,
        createdBy: user.createdBy,
        lastLogin: user.lastAccessDt,
        role: user.role,
        managerId: user.managerId,
        updatedDt: user.updatedDt,
        updatedBy: user.updatedBy,
      };
    } catch (error) {
      this.logger.error(
        `Get current user profile failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }
  }

  async resetPassword(
    userId: string,
    newPainTextPassword: string,
    authUser: AuthUser,
  ) {
    try {
      if (
        authUser.role !== EUserRole.SystemOwner &&
        authUser.role !== EUserRole.Admin
      ) {
        throw new BusinessException(
          '4030',
          'Only system owner, admin can reset password',
        );
      }

      const user = await this.usersRepository.getUserById(userId);
      if (!user || user.activeFlag === false) {
        throw new BusinessException('4040', 'User does not exist or inactive');
      }
      this.assertCanManageRole(authUser, user.role);

      const hashedNewPassword = await bcrypt.hash(newPainTextPassword, 10);
      const resetPassword = await this.usersRepository.resetPassword(
        hashedNewPassword,
        authUser.publicId,
        userId,
      );
      if (!resetPassword) {
        throw new BusinessException('4011', 'Failed to reset password');
      }
    } catch (error) {
      this.logger.error(
        `Reset password failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }
  }

  /**
   * Copies the role's policy onto the stored user. Authorization no longer
   * reads that copy (F-009); kept so existing clients still get a 200.
   */
  async updateUserPermissions(authUser: AuthUser) {
    try {
      const getPermissions = await this.policiesRepository.getPermissionsByRole(
        authUser.role,
      );
      if (!getPermissions?.length) {
        throw new BusinessException(
          '4031',
          'Permission does not exist on role in policies',
        );
      }
      const updatePermissions =
        await this.usersRepository.updateUserPermissions(
          authUser.publicId,
          getPermissions,
        );
      if (!updatePermissions) {
        throw new BusinessException('4011', 'Failed to update user permission');
      }
    } catch (error) {
      this.logger.error(
        `Update user permission failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }
  }

  /**
   * The caller's permissions as authorization sees them: resolved from the
   * role's current policy on this request (F-009), not the stored copy.
   */
  getUserPermissions(authUser: AuthUser): { permissions: string[] } {
    return { permissions: authUser.permissions };
  }

  /**
   * Owner decision D11: only a system owner may manage system owner and admin
   * accounts. An admin manages MNG, ACC, SAL, STC and MEC only.
   */
  private assertCanManageRole(actor: AuthUser, targetRole: string): void {
    if (
      OWNER_MANAGED_ROLES.has(targetRole) &&
      actor.role !== EUserRole.SystemOwner
    ) {
      throw new BusinessException(
        '4030',
        'Only system owner can manage system owner or admin accounts',
      );
    }
  }

  /** An admin may still edit their own profile details, but not their own role or manager. */
  private assertCanUpdateUser(
    actor: AuthUser,
    target: { publicId: string; role: string },
    changesRoleOrManager: boolean,
  ): void {
    const isSelfProfileEdit =
      target.publicId === actor.publicId && !changesRoleOrManager;
    if (isSelfProfileEdit) return;
    this.assertCanManageRole(actor, target.role);
  }
}
