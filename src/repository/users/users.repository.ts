import { Injectable } from '@nestjs/common';
import { FilterQuery, Model } from 'mongoose';
import {
  getUserWithPaginationDto,
  registerDto,
  updateUserDto,
} from '../../routes/user-management/dtos/user-manage.dto';
import { UsersEntity } from './users.schema';
import { InjectModel } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { EUserRole } from 'src/common/dto/roles.enum';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { isDuplicateKeyError } from 'src/common/utils/mongo-error.util';

@Injectable()
export class UsersRepository {
  constructor(
    @InjectModel(UsersEntity.name, 'autoservice')
    private readonly usersEntity: Model<UsersEntity>,
  ) {}

  async getUserByPublicId(publicId: string) {
    const query: FilterQuery<UsersEntity> = { publicId: publicId };
    return await this.usersEntity.findOne(query);
  }

  // async createUserAdmin(userData: registerDto, hashedPassword: string, publicIdCreator: string, permissions: string[]): Promise<boolean> {
  //   try {
  //     await this.usersEntity.create({
  //       publicId: userData.publicId,
  //       credentialId: hashedPassword,
  //       email: userData.email,
  //       phoneNumber: userData.phoneNumber,
  //       firstname: userData.firstname,
  //       lastname: userData.lastname,
  //       activeFlag: true,
  //       role: 'admin',
  //       permissions: permissions,
  //       createdDt: new Date(),
  //       createdBy: publicIdCreator,
  //       parent: null,
  //     });
  //     return true;
  //   } catch (error) {
  //     console.error('Error created user', error);
  //     return false;
  //   }
  // }

  async createUser(
    userData: registerDto,
    hashedPassword: string,
    publicIdCreator: string,
    permissions: string[],
  ): Promise<boolean> {
    try {
      await this.usersEntity.create({
        publicId: userData.publicId,
        credentialId: hashedPassword,
        email: userData.email,
        phoneNumber: userData.phoneNumber,
        firstname: userData.firstname,
        lastname: userData.lastname,
        activeFlag: true,
        role: userData.role.toUpperCase(),
        permissions: permissions,
        createdDt: new Date(),
        createdBy: publicIdCreator,
        managerId: userData.managerId,
      });
      return true;
    } catch (error) {
      // The unique publicId index (F-007) catches a concurrent duplicate.
      if (isDuplicateKeyError(error)) {
        throw new BusinessException('4090', 'User already exists');
      }
      return false;
    }
  }

  async createUserSysOwner(
    userData: registerDto,
    hashedPassword: string,
    permissions: string[],
  ): Promise<boolean> {
    try {
      await this.usersEntity.create({
        publicId: userData.publicId,
        credentialId: hashedPassword,
        email: userData.email,
        phoneNumber: userData.phoneNumber,
        firstname: userData.firstname,
        lastname: userData.lastname,
        activeFlag: true,
        role: EUserRole.SystemOwner,
        permissions: permissions,
        createdDt: new Date(),
      });
      return true;
    } catch (error) {
      // The unique publicId index (F-007) catches a concurrent duplicate.
      if (isDuplicateKeyError(error)) {
        throw new BusinessException('4090', 'User already exists');
      }
      return false;
    }
  }

  async setActiveFlagById(
    userId: string,
    activeFlag: boolean,
    updatedBy: string,
  ): Promise<boolean> {
    const result = await this.usersEntity.updateOne(
      { _id: { $eq: userId } },
      { $set: { activeFlag, updatedBy, updatedDt: new Date() } },
    );
    return result.matchedCount > 0;
  }

  countActiveSystemOwners(): Promise<number> {
    return this.usersEntity.countDocuments({
      role: EUserRole.SystemOwner,
      activeFlag: true,
    });
  }

  async delUserById(userId: string): Promise<boolean> {
    const delUser = await this.usersEntity.deleteOne({
      _id: { $eq: userId },
    });
    return delUser.deletedCount > 0;
  }

  async getUsersWithPaginated(
    query: getUserWithPaginationDto,
    pagination: { page: number; limit: number; skip: number },
  ) {
    const { page, limit, skip } = pagination;
    const params: FilterQuery<UsersEntity> = {};
    if (query.managerId) {
      // An exact id, not a pattern (F-018).
      params.managerId = query.managerId;
    }

    if (query.role) {
      params.role = query.role;
    }

    if (query.publicId) {
      params.publicId = query.publicId;
    }

    const [data, total] = await Promise.all([
      this.usersEntity.find(params).skip(skip).limit(limit).lean(),
      this.usersEntity.countDocuments(params),
    ]);

    return {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      data,
    };
  }

  async updateUserByUserId(
    data: updateUserDto,
    updateBy: string,
    userId: string,
    permissions?: string[],
  ) {
    const updateResult = await this.usersEntity.updateOne(
      { _id: { $eq: userId } },
      {
        $set: {
          ...data,
          ...(permissions ? { permissions } : {}),
          updatedBy: updateBy,
          updatedDt: new Date(),
        },
      },
    );
    return updateResult.modifiedCount > 0;
  }

  async getUserById(userId: string) {
    const query: FilterQuery<UsersEntity> = {
      _id: { $eq: userId },
    };
    return await this.usersEntity.findOne(query);
  }

  async resetPassword(password: string, updateBy: string, id: string) {
    const updateResult = await this.usersEntity.updateOne(
      { _id: { $eq: id } },
      {
        $set: {
          credentialId: password,
          updatedBy: updateBy,
          updatedDt: new Date(),
        },
      },
    );
    return updateResult.modifiedCount > 0;
  }

  async updateLastLogin(publicId: string) {
    const updateResult = await this.usersEntity.updateOne(
      { publicId: publicId },
      {
        $set: {
          lastAccessDt: new Date(),
        },
      },
    );
    return updateResult.modifiedCount > 0;
  }

  /**
   * Display names ("firstname lastname") for the given publicIds, read in one
   * query. Ids without a user or without a name are left out of the map.
   */
  async findDisplayNamesByPublicIds(
    publicIds: readonly string[],
  ): Promise<Map<string, string>> {
    if (publicIds.length === 0) return new Map();
    const users = await this.usersEntity
      .find(
        { publicId: { $in: publicIds } },
        { _id: 0, publicId: 1, firstname: 1, lastname: 1 },
      )
      .lean<Pick<UsersEntity, 'publicId' | 'firstname' | 'lastname'>[]>();
    const names = new Map<string, string>();
    for (const user of users) {
      const name = [user.firstname, user.lastname].filter(Boolean).join(' ');
      if (name) names.set(user.publicId, name);
    }
    return names;
  }

  /**
   * id → managerId for every user holding one of the roles. Read in one query
   * so a reporting-line cycle can be checked in memory.
   */
  async findManagerLinksByRoles(
    roles: readonly string[],
  ): Promise<Map<string, string | undefined>> {
    const users = await this.usersEntity
      .find({ role: { $in: roles } }, { _id: 1, managerId: 1 })
      .lean<{ _id: Types.ObjectId; managerId?: string }[]>();
    return new Map(
      users.map((user) => [user._id.toString(), user.managerId ?? undefined]),
    );
  }

  async getUsersByIds(userIds: string[]) {
    return await this.usersEntity.find({
      _id: { $in: userIds },
    });
  }

  async updateUserPermissions(publicId: string, permissions: string[]) {
    const updateResult = await this.usersEntity.updateOne(
      { publicId: publicId },
      {
        $set: {
          permissions: permissions,
          updatedDt: new Date(),
          updatedBy: publicId,
        },
      },
    );
    return updateResult.modifiedCount > 0;
  }
}
