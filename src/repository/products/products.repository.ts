import { Injectable, Logger } from '@nestjs/common';
import { ClientSession, FilterQuery, Model, Types } from 'mongoose';
import { ProductsEntity } from './products.schema';
import { InjectModel } from '@nestjs/mongoose';
import {
  createProductDto,
  getProductListDto,
  updateProductDto,
} from 'src/routes/products/dtos/products.dto';
import { AuthUser } from 'src/types/user.type';
import {
  ICreateProductResponse,
  IProduct,
  IProductSnapshot,
} from 'src/routes/products/interfaces/products.interface';
import { mapMongoId } from 'src/common/helper/mongo.helper';
import { SortCriterial } from 'src/common/pipes/parse-sort.pipe';
import { StockEntity } from '../stock/stock.schema';
import { searchPattern } from 'src/common/utils/regex.util';

@Injectable()
export class ProductsRepository {
  private readonly logger = new Logger(ProductsRepository.name);

  constructor(
    @InjectModel(ProductsEntity.name, 'autoservice')
    private readonly productsEntity: Model<ProductsEntity>,
    @InjectModel(StockEntity.name, 'autoservice')
    private readonly stockEntity: Model<StockEntity>,
  ) {}

  async getProductById(productId: string): Promise<IProduct | null> {
    const product = await this.productsEntity
      .findOne({ _id: new Types.ObjectId(productId), isDeleted: { $ne: true } })
      .lean()
      .exec();

    return product ? mapMongoId(product) : null;
  }

  async setStockedFlag(
    productId: string,
    isStocked: boolean,
    user: AuthUser,
    session?: ClientSession,
  ): Promise<void> {
    await this.productsEntity.updateOne(
      { _id: new Types.ObjectId(productId), isDeleted: { $ne: true } },
      {
        $set: {
          isStocked,
          updatedBy: user.publicId,
          updatedDt: new Date(),
        },
      },
      { session },
    );
  }

  async startSession(): Promise<ClientSession> {
    return this.productsEntity.db.startSession();
  }

  async getProductBySku(sku: string): Promise<IProduct | null> {
    const product = await this.productsEntity
      .findOne({ sku: sku })
      .lean()
      .exec();

    if (!product) {
      return null;
    }
    return mapMongoId(product);
  }

  async getProductNamesByIds(
    productIds: Array<string | Types.ObjectId>,
  ): Promise<Map<string, string>> {
    if (!productIds.length) {
      return new Map();
    }

    const products = await this.productsEntity
      .find({
        _id: { $in: productIds },
        isDeleted: { $ne: true },
      })
      .select({ name: 1 })
      .lean()
      .exec();

    return new Map(
      products.map((product) => [product._id.toString(), product.name]),
    );
  }

  /** sku and name of active products, keyed by id, for line snapshots. */
  async getProductSnapshotsByIds(
    productIds: string[],
    session?: ClientSession,
  ): Promise<Map<string, IProductSnapshot>> {
    if (!productIds.length) return new Map();

    const products = await this.productsEntity
      .find({
        _id: { $in: productIds },
        isDeleted: { $ne: true },
      })
      .select({ sku: 1, name: 1 })
      .session(session ?? null)
      .lean()
      .exec();

    return new Map(
      products.map((product) => [
        product._id.toString(),
        { sku: product.sku, name: product.name },
      ]),
    );
  }

  async createProduct(
    key: string,
    productData: createProductDto,
    user: AuthUser,
    session?: ClientSession,
  ): Promise<ICreateProductResponse | undefined> {
    try {
      const [created] = await this.productsEntity.create(
        [
          {
            ...productData,
            sku: key,
            media: productData.images,
            isDeleted: false,
            createdBy: user.publicId,
            createdDt: new Date(),
            updatedBy: user.publicId,
            updatedDt: new Date(),
          },
        ],
        {
          session,
        },
      );

      return mapMongoId(created.toObject());
    } catch (error) {
      this.logger.error(
        `Error creating product: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }
  }

  async updateProductBySku(
    sku: string,
    updateData: updateProductDto,
    user: AuthUser,
  ) {
    const { images, ...productFields } = updateData;
    return await this.productsEntity.updateOne(
      { sku: sku },
      {
        $set: {
          ...productFields,
          ...(images ? { media: images } : {}),
          updatedBy: user.publicId,
          updatedDt: new Date(),
        },
      },
    );
  }

  async getListProducts(
    pagination: { page: number; limit: number; skip: number },
    query: getProductListDto,
    sortBy: SortCriterial,
  ) {
    const { page, limit, skip } = pagination;

    const filter: FilterQuery<ProductsEntity> = {};

    filter.isDeleted = { $ne: true };

    // ดึงค่า keyword ออกมาจาก sku หรือ name ตัวใดตัวหนึ่ง
    const keyword = query.sku || query.name;

    if (keyword) {
      const searchRegex = { $regex: searchPattern(keyword), $options: 'i' };

      // ใช้ $or เพื่อหาทั้งจาก sku OR name OR code
      filter.$or = [
        { sku: searchRegex },
        { name: searchRegex },
        { code: searchRegex }, // แถม search จาก code ด้วยหากใน DB เก็บช่องนี้
      ];
    }

    if (query.categoryId) {
      filter.categoryId = query.categoryId;
    }

    if (query.brandId) {
      filter.brandId = query.brandId;
    }

    if (query.status) {
      filter.status = query.status;
    }

    if (query.isStocked !== undefined) {
      if (query.isStocked) {
        const stockedProductIds = await this.stockEntity
          .find({ isDeleted: { $ne: true } })
          .distinct('productId')
          .exec();
        filter._id = { $in: stockedProductIds };
      } else {
        filter.isStocked = false;
      }
    }

    const [data, total] = await Promise.all([
      this.productsEntity
        .find(filter)
        .sort(sortBy)
        .skip(skip)
        .limit(limit)
        .lean(),
      this.productsEntity.countDocuments(filter), // ต้องส่ง filter เข้าไปคำนวณจำนวนด้วย
    ]);

    return {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      products: data.map((product) => mapMongoId(product)) as IProduct[],
    };
  }

  async deleteProductBySku(sku: string, authUser: AuthUser): Promise<boolean> {
    try {
      const result = await this.productsEntity.updateOne(
        {
          sku,
          isDeleted: { $ne: true },
        },
        {
          $set: {
            isDeleted: true,
            deletedDt: new Date(),
            deletedBy: authUser.publicId,
          },
        },
      );

      return result.modifiedCount > 0;
    } catch (error) {
      this.logger.error(
        `Error deleting product: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      return false;
    }
  }
}
