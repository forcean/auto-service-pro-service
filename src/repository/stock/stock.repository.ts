import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, FilterQuery, Model, Types } from 'mongoose';

import { AuthUser } from 'src/types/user.type';
import { StockEntity } from './stock.schema';
import {
  CreateStockDto,
  getStockListDto,
  UpdateStockDto,
} from 'src/routes/stock-management/dtos/stock-management.dto';
import { IStockManagementResponse } from 'src/routes/stock-management/interfaces/stock-management.interface';
import { mapMongoId } from 'src/common/helper/mongo.helper';
import { EStockStatus } from 'src/routes/stock-management/enums/stock.enum';

@Injectable()
export class StocksRepository {
  constructor(
    @InjectModel(StockEntity.name, 'autoservice')
    private readonly stockModel: Model<StockEntity>,
  ) {}

  async startSession(): Promise<ClientSession> {
    return this.stockModel.db.startSession();
  }

  async createStock(
    payload: CreateStockDto,
    authUser: AuthUser,
    session?: ClientSession,
  ): Promise<StockEntity> {
    const stock = new this.stockModel({
      ...payload,
      productId: new Types.ObjectId(payload.productId),
      warehouseId: payload.warehouseId
        ? new Types.ObjectId(payload.warehouseId)
        : null,
      createdBy: authUser.publicId,
      createdDt: new Date(),
      updatedBy: authUser.publicId,
      updatedDt: new Date(),
      isDeleted: false,
    });

    return stock.save({
      session,
    });
  }

  async getAllForStockCount(productIds?: string[], session?: ClientSession) {
    const match: FilterQuery<StockEntity> = { isDeleted: { $ne: true } };
    if (productIds) {
      match.productId = { $in: productIds.map((id) => new Types.ObjectId(id)) };
    }
    return this.stockModel
      .aggregate<{
        productId: string;
        sku: string;
        productName: string;
        quantity: number;
        reserved: number;
      }>([
        { $match: match },
        {
          $lookup: {
            from: 'products',
            localField: 'productId',
            foreignField: '_id',
            as: 'product',
          },
        },
        { $unwind: { path: '$product', preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 0,
            productId: { $toString: '$productId' },
            sku: 1,
            productName: { $ifNull: ['$product.name', '$sku'] },
            quantity: 1,
            reserved: 1,
          },
        },
        { $sort: { sku: 1 } },
      ])
      .session(session ?? null)
      .exec();
  }

  async getById(id: string): Promise<StockEntity | null> {
    return this.stockModel
      .findOne({
        _id: id,
        isDeleted: { $ne: true },
      })
      .lean()
      .exec();
  }

  async getByProductId(
    productId: string,
    session?: ClientSession,
  ): Promise<IStockManagementResponse | null> {
    const stock = await this.stockModel
      .findOne({
        productId: new Types.ObjectId(productId),
        isDeleted: { $ne: true },
      })
      .session(session ?? null)
      .lean()
      .exec();

    if (!stock) {
      return null;
    }

    return mapMongoId(stock);
  }

  async setAverageCost(
    productId: string,
    averageCost: number,
    session?: ClientSession,
  ) {
    return this.stockModel.updateOne(
      { productId: new Types.ObjectId(productId), isDeleted: { $ne: true } },
      { $set: { averageCost } },
      { session },
    );
  }

  async getBySku(sku: string): Promise<IStockManagementResponse | null> {
    const stock = await this.stockModel
      .findOne({
        sku,
        isDeleted: { $ne: true },
      })
      .lean()
      .exec();
    if (!stock) {
      return null;
    }
    return mapMongoId(stock);
  }

  listForAccounting(session?: ClientSession) {
    return this.stockModel
      .aggregate<{
        productId: string;
        sku: string;
        productName: string;
        quantity: number;
        averageCost: number;
        reserved: number;
      }>([
        { $match: { isDeleted: { $ne: true } } },
        {
          $lookup: {
            from: 'products',
            localField: 'productId',
            foreignField: '_id',
            as: 'product',
          },
        },
        { $unwind: { path: '$product', preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 0,
            productId: { $toString: '$productId' },
            sku: 1,
            productName: { $ifNull: ['$product.name', '$sku'] },
            quantity: 1,
            averageCost: 1,
            reserved: 1,
          },
        },
        { $sort: { sku: 1 } },
      ])
      .session(session ?? null)
      .exec();
  }

  setOpeningBalance(
    productId: string,
    quantity: number,
    averageCost: number,
    session: ClientSession,
  ) {
    return this.stockModel.updateOne(
      { productId: new Types.ObjectId(productId), isDeleted: { $ne: true } },
      { $set: { quantity, averageCost } },
      { session },
    );
  }

  async getInventoryValuation() {
    const [result] = await this.stockModel
      .aggregate<{
        quantity: number;
        value: number;
        itemCount: number;
      }>([
        { $match: { isDeleted: { $ne: true } } },
        {
          $group: {
            _id: null,
            quantity: { $sum: '$quantity' },
            value: { $sum: { $multiply: ['$quantity', '$averageCost'] } },
            itemCount: { $sum: 1 },
          },
        },
      ])
      .exec();
    return {
      quantity: result?.quantity ?? 0,
      value: result?.value ?? 0,
      itemCount: result?.itemCount ?? 0,
    };
  }

  async existsByProductId(productId: string): Promise<boolean> {
    const count = await this.stockModel.countDocuments({
      productId,
      isDeleted: { $ne: true },
    });

    return count > 0;
  }

  async existsBySku(sku: string): Promise<boolean> {
    const count = await this.stockModel.countDocuments({
      sku,
      isDeleted: { $ne: true },
    });

    return count > 0;
  }

  async getStocks(filter: FilterQuery<StockEntity>, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const query = {
      ...filter,
      isDeleted: { $ne: true },
    };
    const [data, total] = await Promise.all([
      this.stockModel
        .find(query)
        .sort({
          updatedDt: -1,
        })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),

      this.stockModel.countDocuments(query),
    ]);

    return {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      data: data.map((stock) => mapMongoId(stock)),
    };
  }

  async getStockList(dto: getStockListDto, page = 1, limit = 20) {
    const filter: FilterQuery<StockEntity> = {};
    const available = { $subtract: ['$quantity', '$reserved'] };

    if (dto.keyword?.trim()) {
      filter.sku = { $regex: dto.keyword.trim(), $options: 'i' };
    }

    if (dto.warehouseId) {
      filter.warehouseId = new Types.ObjectId(dto.warehouseId);
    }

    if (dto.status === EStockStatus.OUT) {
      filter.$expr = { $lte: [available, 0] };
    } else if (dto.status === EStockStatus.LOW) {
      filter.$expr = {
        $and: [{ $gt: [available, 0] }, { $lte: [available, '$minStock'] }],
      };
    } else if (dto.status === EStockStatus.NORMAL) {
      filter.$expr = { $gt: [available, '$minStock'] };
    } else if (dto.alertOnly) {
      filter.$expr = { $lte: [available, '$minStock'] };
    }

    return this.getStocks(filter, page, limit);
  }

  async updateByProductId(
    productId: string,
    updateData: UpdateStockDto,
    authUser: AuthUser,
    session?: ClientSession,
  ): Promise<boolean> {
    const result = await this.stockModel.updateOne(
      {
        productId: new Types.ObjectId(productId),
        isDeleted: {
          $ne: true,
        },
      },
      {
        $set: {
          ...updateData,
          updatedBy: authUser.publicId,
          updatedDt: new Date(),
        },
      },
      { session },
    );

    return result.modifiedCount > 0;
  }

  async increaseStock(
    productId: string,
    quantity: number,
    authUser: AuthUser,
    session?: ClientSession,
  ): Promise<boolean> {
    const result = await this.stockModel.updateOne(
      {
        productId: new Types.ObjectId(productId),
        isDeleted: { $ne: true },
      },
      {
        $inc: {
          quantity,
        },
        $set: {
          updatedBy: authUser.publicId,
          updatedDt: new Date(),
        },
      },
      { session },
    );

    return result.modifiedCount > 0;
  }

  async decreaseStock(
    productId: string,
    quantity: number,
    authUser: AuthUser,
    session?: ClientSession,
  ): Promise<boolean> {
    const result = await this.stockModel.updateOne(
      {
        productId: new Types.ObjectId(productId),
        quantity: {
          $gte: quantity,
        },
        isDeleted: {
          $ne: true,
        },
      },
      {
        $inc: {
          quantity: -quantity,
        },
        $set: {
          updatedBy: authUser.publicId,

          updatedDt: new Date(),
        },
      },
      { session },
    );

    return result.modifiedCount > 0;
  }

  async increaseReserved(
    productId: string,
    quantity: number,
    authUser: AuthUser,
    session?: ClientSession,
  ): Promise<boolean> {
    const result = await this.stockModel.updateOne(
      {
        productId: new Types.ObjectId(productId),
        isDeleted: {
          $ne: true,
        },
      },
      {
        $inc: {
          reserved: quantity,
        },
        $set: {
          updatedBy: authUser.publicId,
          updatedDt: new Date(),
        },
      },
      { session },
    );

    return result.modifiedCount > 0;
  }

  async decreaseReserved(
    productId: string,
    quantity: number,
    authUser: AuthUser,
    session?: ClientSession,
  ): Promise<boolean> {
    const result = await this.stockModel.updateOne(
      {
        productId: new Types.ObjectId(productId),
        reserved: {
          $gte: quantity,
        },
        isDeleted: {
          $ne: true,
        },
      },
      {
        $inc: {
          reserved: -quantity,
        },
        $set: {
          updatedBy: authUser.publicId,
          updatedDt: new Date(),
        },
      },
      { session },
    );

    return result.modifiedCount > 0;
  }

  async softDelete(productId: string, authUser: AuthUser): Promise<boolean> {
    const result = await this.stockModel.updateOne(
      {
        productId: new Types.ObjectId(productId),
        isDeleted: {
          $ne: true,
        },
      },
      {
        $set: {
          isDeleted: true,
          deletedBy: authUser.publicId,
          deletedDt: new Date(),
          updatedBy: authUser.publicId,
          updatedDt: new Date(),
        },
      },
    );

    return result.modifiedCount > 0;
  }

  async restore(productId: string, authUser: AuthUser): Promise<boolean> {
    const result = await this.stockModel.updateOne(
      {
        productId: new Types.ObjectId(productId),
        isDeleted: true,
      },
      {
        $set: {
          isDeleted: false,
          updatedBy: authUser.publicId,
          updatedDt: new Date(),
        },
        $unset: {
          deletedBy: 1,
          deletedDt: 1,
        },
      },
    );

    return result.modifiedCount > 0;
  }

  async consumeReservedStock(
    productId: string,
    quantity: number,
    authUser: AuthUser,
    session?: ClientSession,
  ): Promise<boolean> {
    const result = await this.stockModel.updateOne(
      {
        productId: new Types.ObjectId(productId),
        quantity: { $gte: quantity },
        reserved: { $gte: quantity },
        isDeleted: { $ne: true },
      },
      {
        $inc: {
          quantity: -quantity,
          reserved: -quantity,
        },
        $set: {
          updatedBy: authUser.publicId,
          updatedDt: new Date(),
        },
      },
      { session },
    );

    return result.modifiedCount > 0;
  }
}
