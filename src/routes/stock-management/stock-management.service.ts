import { Inject, Injectable } from '@nestjs/common';
import { ClientSession } from 'mongoose';

import { BusinessException } from 'src/common/exceptions/business.exception';
import { getPagination } from 'src/common/utils/pagination.util';
import type { SortCriterial } from 'src/common/pipes/parse-sort.pipe';

import { StocksRepository } from 'src/repository/stock/stock.repository';
import { StockMovementRepository } from 'src/repository/stock-movement/stock-movement.repository';
import { ProductsRepository } from 'src/repository/products/products.repository';

import { AuthUser } from 'src/types/user.type';

import {
  AdjustStockDto,
  CreateStockDto,
  CreateStockMovementDto,
  getMovementListDto,
  getStockListDto,
  IssueStockDto,
  ReceiveStockDto,
  ReleaseReservationDto,
  ReserveStockDto,
  ReturnStockDto,
  UpdateStockDto,
} from './dtos/stock-management.dto';

import {
  EStockMovementType,
  EStockReferenceType,
  EStockStatus,
} from './enums/stock.enum';

import { IStockManagementResponse } from './interfaces/stock-management.interface';
import { calculateMovingAverageCost } from './moving-average.util';
import { AccountingService } from '../accounting/accounting.service';
import { multiplyMoney, roundMoney } from 'src/common/utils/money.util';

const MIN_STOCK = 5;

@Injectable()
export class StockManagementService {
  constructor(
    @Inject(StocksRepository)
    private readonly stocksRepository: StocksRepository,

    @Inject(StockMovementRepository)
    private readonly movementRepository: StockMovementRepository,

    @Inject(ProductsRepository)
    private readonly productsRepository: ProductsRepository,
    @Inject(AccountingService)
    private readonly accountingService: AccountingService,
  ) {}

  async getStockDetail(productId: string) {
    const stock = await this.ensureStockExists(productId);

    return this.mapStockResponse(stock);
  }

  async getStockDetailBySku(sku: string) {
    const stock = await this.stocksRepository.getBySku(sku);

    if (!stock) {
      throw new BusinessException('4040', 'Stock not found');
    }

    return this.mapStockResponse(stock);
  }

  async getStockList(dto: getStockListDto) {
    const paging = getPagination(dto);
    const result = await this.stocksRepository.getStockList(
      dto,
      paging.page,
      paging.limit,
    );
    const productNames = await this.productsRepository.getProductNamesByIds(
      result.data.map((stock) => stock.productId),
    );

    return {
      ...result,
      data: result.data.map((stock) => ({
        ...this.mapStockResponse(stock),
        productName: productNames.get(stock.productId.toString()) ?? stock.sku,
      })),
    };
  }

  async getMovementHistory(productId: string) {
    await this.ensureStockExists(productId);

    return this.movementRepository.getMovements(productId);
  }

  async getMovementList(dto: getMovementListDto, sortBy: SortCriterial | null) {
    const paging = getPagination(dto);

    return this.movementRepository.getListMovements(dto, paging, sortBy);
  }

  async getMovementSummary() {
    return this.movementRepository.getMovementSummary();
  }

  async createStock(
    payload: CreateStockDto,
    user: AuthUser,
    session?: ClientSession,
  ) {
    if (
      payload.quantity > 0 &&
      (await this.accountingService.isActive(session))
    ) {
      throw new BusinessException(
        '4001',
        'Create stock with zero quantity, then receive it through an approved purchase order',
      );
    }
    await this.validateCreateStock(payload.productId);

    const stock = await this.stocksRepository.createStock(
      {
        ...payload,
        quantity: payload.quantity ?? 0,
        reserved: payload.reserved ?? 0,
        minStock: payload.minStock ?? MIN_STOCK,
      },
      user,
      session,
    );

    await this.productsRepository.setStockedFlag(
      payload.productId,
      true,
      user,
      session,
    );
    return stock;
  }

  async updateStock(
    productId: string,
    payload: UpdateStockDto,
    user: AuthUser,
  ) {
    await this.ensureStockExists(productId);

    const updated = await this.stocksRepository.updateByProductId(
      productId,
      payload,
      user,
    );

    if (!updated) {
      throw new BusinessException('5001', 'Update stock failed');
    }

    await this.productsRepository.setStockedFlag(productId, true, user);
    return { success: true };
  }

  async deleteStock(productId: string, user: AuthUser) {
    const stock = await this.ensureStockExists(productId);
    if (stock.quantity > 0 || stock.reserved > 0) {
      throw new BusinessException(
        '4001',
        'Adjust stock to zero and release reservations before deleting its record',
      );
    }

    const deleted = await this.stocksRepository.softDelete(productId, user);

    if (!deleted) {
      throw new BusinessException('5002', 'Delete stock failed');
    }

    await this.productsRepository.setStockedFlag(productId, false, user);

    return { success: true };
  }

  async deleteStockBySku(sku: string, user: AuthUser) {
    const product = await this.productsRepository.getProductBySku(sku);
    if (!product) throw new BusinessException('4040', 'Product not found');
    return this.deleteStock(product.id, user);
  }

  async receiveStock(
    productId: string,
    dto: ReceiveStockDto,
    user: AuthUser,
    session?: ClientSession,
    unitCost?: number,
  ) {
    if (!session) {
      const ownSession = await this.stocksRepository.startSession();
      try {
        let result: unknown;
        await ownSession.withTransaction(async () => {
          result = await this.receiveStock(
            productId,
            dto,
            user,
            ownSession,
            unitCost,
          );
        });
        return result;
      } finally {
        await ownSession.endSession();
      }
    }
    const existingStock = await this.stocksRepository.getByProductId(
      productId,
      session,
    );
    const product = await this.productsRepository.getProductById(productId);
    if (!product) throw new BusinessException('4040', 'Product not found');
    if (!existingStock) {
      await this.createStock(
        {
          productId,
          sku: product.sku,
          quantity: 0,
          averageCost: unitCost ?? product.price?.cost ?? 0,
          minStock: MIN_STOCK,
        },
        user,
        session,
      );
    }

    const oldQuantity = existingStock?.quantity ?? 0;
    const previousCost = existingStock?.averageCost ?? product.price?.cost ?? 0;
    const incomingCost = unitCost ?? product.price?.cost ?? 0;
    const newCost = calculateMovingAverageCost(
      oldQuantity,
      previousCost,
      dto.quantity,
      incomingCost,
    );
    const result = await this.processMovement(
      productId,
      dto,
      user,
      EStockMovementType.RECEIVE,
      session,
    );
    await this.stocksRepository.setAverageCost(productId, newCost, session);
    if (dto.referenceType !== EStockReferenceType.PURCHASE_ORDER) {
      const amount = multiplyMoney(incomingCost, dto.quantity);
      if (amount > 0) {
        await this.accountingService.postSource(
          {
            date: new Date(),
            description: `Manual stock receipt ${result.movementId}`,
            sourceType: 'STOCK_RECEIVE',
            sourceId: result.movementId,
            createdBy: user.publicId,
            lines: [
              { accountCode: '1300', debit: amount, credit: 0 },
              { accountCode: '4400', debit: 0, credit: amount },
            ],
          },
          session,
        );
      }
    }
    return result;
  }

  // async issueStock(
  //   productId: string,
  //   dto: IssueStockDto,
  //   user: AuthUser,
  //   session?: ClientSession,
  // ) {
  //   return this.processMovement(
  //     productId,
  //     dto,
  //     user,
  //     EStockMovementType.ISSUE,
  //     session,
  //   );
  // }

  async returnStock(productId: string, dto: ReturnStockDto, user: AuthUser) {
    const session = await this.stocksRepository.startSession();
    try {
      let result: unknown;
      await session.withTransaction(async () => {
        const stock = await this.ensureStockExists(productId, session);
        const product =
          stock.averageCost === undefined
            ? await this.productsRepository.getProductById(productId)
            : null;
        const unitCost = stock.averageCost ?? product?.price?.cost ?? 0;
        const movement = await this.processMovement(
          productId,
          dto,
          user,
          EStockMovementType.RETURN,
          session,
        );
        const amount = multiplyMoney(unitCost, dto.quantity);
        if (amount > 0) {
          await this.accountingService.postSource(
            {
              date: new Date(),
              description: `Stock return ${movement.movementId}`,
              sourceType: 'STOCK_RETURN',
              sourceId: movement.movementId,
              createdBy: user.publicId,
              lines: [
                { accountCode: '1300', debit: amount, credit: 0 },
                {
                  accountCode:
                    dto.referenceType === EStockReferenceType.PART_ISSUE
                      ? '5100'
                      : '4400',
                  debit: 0,
                  credit: amount,
                },
              ],
            },
            session,
          );
        }
        result = movement;
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  /** Returns issued parts to stock and reverses their issue-time inventory cost. */
  async returnPartIssueStock(
    productId: string,
    dto: ReturnStockDto,
    user: AuthUser,
    session: ClientSession,
  ) {
    if (!dto.referenceId) {
      throw new BusinessException(
        '4001',
        'Part issue reference is required for an issued part return',
      );
    }
    const stock = await this.ensureStockExists(productId, session);
    const product =
      stock.averageCost === undefined
        ? await this.productsRepository.getProductById(productId)
        : null;
    const currentAverageCost = stock.averageCost ?? product?.price?.cost ?? 0;
    const issueAverageCost =
      await this.movementRepository.getAverageIssuedUnitCost(
        dto.referenceId,
        productId,
        session,
      );
    const unitCost = issueAverageCost ?? currentAverageCost;
    const movement = await this.processMovement(
      productId,
      dto,
      user,
      EStockMovementType.RETURN,
      session,
      unitCost,
    );
    const newQuantity = stock.quantity + dto.quantity;
    const newAverageCost =
      newQuantity > 0
        ? roundMoney(
            (stock.quantity * currentAverageCost + dto.quantity * unitCost) /
              newQuantity,
          )
        : 0;
    const averageCostUpdate = await this.stocksRepository.setAverageCost(
      productId,
      newAverageCost,
      session,
    );
    if (averageCostUpdate.matchedCount !== 1) {
      throw new BusinessException(
        '5002',
        'Failed to update stock cost after part return',
      );
    }

    const amount = multiplyMoney(unitCost, dto.quantity);
    if (amount > 0) {
      await this.accountingService.postSource(
        {
          date: new Date(),
          description: `Returned issued parts ${movement.movementId}`,
          sourceType: 'PART_ISSUE_RETURN',
          sourceId: movement.movementId,
          createdBy: user.publicId,
          lines: [
            { accountCode: '1300', debit: amount, credit: 0 },
            { accountCode: '5100', debit: 0, credit: amount },
          ],
        },
        session,
      );
    }
    return movement;
  }

  async adjustStock(productId: string, dto: AdjustStockDto, user: AuthUser) {
    const session = await this.stocksRepository.startSession();
    try {
      let result: unknown;
      await session.withTransaction(async () => {
        result = await this.adjustStockInSession(productId, dto, user, session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  async adjustStockInSession(
    productId: string,
    dto: AdjustStockDto,
    user: AuthUser,
    session: ClientSession,
  ) {
    const stock = await this.ensureStockExists(productId, session);
    if (dto.actualQuantity < stock.reserved) {
      throw new BusinessException(
        '4001',
        'Actual quantity cannot be below reserved quantity',
      );
    }
    const updated = await this.stocksRepository.updateByProductId(
      productId,
      { quantity: dto.actualQuantity },
      user,
      session,
    );
    if (!updated && dto.actualQuantity !== stock.quantity) {
      throw new BusinessException('5002', 'Stock adjustment failed');
    }
    const movement = await this.createMovementRecord(
      stock,
      dto,
      user,
      EStockMovementType.ADJUST,
      stock.quantity,
      dto.actualQuantity,
      session,
    );
    const difference = dto.actualQuantity - stock.quantity;
    if (difference !== 0) {
      const product =
        stock.averageCost === undefined
          ? await this.productsRepository.getProductById(productId)
          : null;
      const unitCost = stock.averageCost ?? product?.price?.cost ?? 0;
      const amount = multiplyMoney(unitCost, Math.abs(difference));
      if (amount > 0) {
        await this.accountingService.postSource(
          {
            date: new Date(),
            description: `Stock count adjustment ${movement}`,
            sourceType: 'STOCK_ADJUST',
            sourceId: movement,
            createdBy: user.publicId,
            lines:
              difference > 0
                ? [
                    { accountCode: '1300', debit: amount, credit: 0 },
                    { accountCode: '4400', debit: 0, credit: amount },
                  ]
                : [
                    { accountCode: '6200', debit: amount, credit: 0 },
                    { accountCode: '1300', debit: 0, credit: amount },
                  ],
          },
          session,
        );
      }
    }
    return {
      success: true,
      beforeQty: stock.quantity,
      afterQty: dto.actualQuantity,
      movementId: movement,
    };
  }

  async reserveStock(
    productId: string,
    dto: ReserveStockDto,
    user: AuthUser,
    session?: ClientSession,
  ) {
    const stock = await this.validateAvailableStock(
      productId,
      dto.quantity,
      session,
    );

    await this.stocksRepository.increaseReserved(
      productId,
      dto.quantity,
      user,
      session,
    );

    await this.createMovementRecord(
      stock,
      dto,
      user,
      EStockMovementType.RESERVE,
      stock.reserved,
      stock.reserved + dto.quantity,
      session,
    );

    return {
      success: true,
      reservedQty: dto.quantity,
    };
  }

  // "ยกเลิกการจอง แต่ของยังไม่ได้ถูกใช้"
  async releaseReservation(
    productId: string,
    dto: ReleaseReservationDto,
    user: AuthUser,
    session?: ClientSession,
  ) {
    const stock = await this.ensureStockExists(productId, session);

    if (stock.reserved < dto.quantity) {
      throw new BusinessException('4003', 'Reserved quantity not enough');
    }

    const beforeReserved = stock.reserved;
    const afterReserved = beforeReserved - dto.quantity;

    await this.stocksRepository.decreaseReserved(
      productId,
      dto.quantity,
      user,
      session,
    );

    await this.createMovementRecord(
      stock,
      dto,
      user,
      EStockMovementType.RELEASE,
      beforeReserved,
      afterReserved,
      session,
    );

    return {
      success: true,
      releasedQty: dto.quantity,
      beforeReserved,
      afterReserved,
      available: stock.quantity - afterReserved,
    };
  }

  // "ของที่จองไว้ ถูกนำไปใช้จริงแล้ว"
  async consumeReservedStock(
    productId: string,
    dto: IssueStockDto,
    user: AuthUser,
    session?: ClientSession,
  ) {
    const stock = await this.ensureStockExists(productId, session);
    const product =
      stock.averageCost === undefined
        ? await this.productsRepository.getProductById(productId)
        : null;
    const unitCost = stock.averageCost ?? product?.price?.cost ?? 0;

    if (stock.reserved < dto.quantity) {
      throw new BusinessException('4003', 'Reserved quantity not enough');
    }

    const beforeQty = stock.quantity;
    const consumed = await this.stocksRepository.consumeReservedStock(
      productId,
      dto.quantity,
      user,
      session,
    );

    if (!consumed) {
      throw new BusinessException('5002', 'Failed to consume reserved stock');
    }

    const afterQty = beforeQty - dto.quantity;

    const movementId = await this.createMovementRecord(
      stock,
      dto,
      user,
      EStockMovementType.ISSUE,
      beforeQty,
      afterQty,
      session,
      unitCost,
    );

    return {
      success: true,
      beforeQty,
      afterQty,
      movementId,
      unitCost,
    };
  }

  private async processMovement(
    productId: string,
    dto: ReceiveStockDto | IssueStockDto | ReturnStockDto,
    user: AuthUser,
    type: EStockMovementType,
    session?: ClientSession,
    unitCost?: number,
  ) {
    const stock =
      type === EStockMovementType.ISSUE
        ? await this.validateAvailableStock(productId, dto.quantity, session)
        : await this.ensureStockExists(productId, session);

    const beforeQty = stock.quantity;

    await this.applyMovement(productId, dto.quantity, user, type, session);

    const afterQty = this.calculateAfterQty(beforeQty, dto.quantity, type);

    const movementId = await this.createMovementRecord(
      stock,
      dto,
      user,
      type,
      beforeQty,
      afterQty,
      session,
      unitCost,
    );

    return {
      success: true,
      beforeQty,
      afterQty,
      movementId,
    };
  }

  private async applyMovement(
    productId: string,
    quantity: number,
    user: AuthUser,
    type: EStockMovementType,
    session?: ClientSession,
  ) {
    if (
      type === EStockMovementType.RECEIVE ||
      type === EStockMovementType.RETURN
    ) {
      await this.stocksRepository.increaseStock(
        productId,
        quantity,
        user,
        session,
      );

      return;
    }

    await this.stocksRepository.decreaseStock(
      productId,
      quantity,
      user,
      session,
    );
  }

  private calculateAfterQty(
    beforeQty: number,
    quantity: number,
    type: EStockMovementType,
  ) {
    if (type === EStockMovementType.ISSUE) {
      return beforeQty - quantity;
    }

    return beforeQty + quantity;
  }

  private async createMovementRecord(
    stock: IStockManagementResponse,
    dto: any,
    user: AuthUser,
    movementType: EStockMovementType,
    beforeQty: number,
    afterQty: number,
    session?: ClientSession,
    unitCost?: number,
  ) {
    const movement: CreateStockMovementDto = {
      productId: stock.productId.toString(),
      sku: stock.sku,
      movementType,
      quantity: Math.abs(afterQty - beforeQty),
      beforeQty,
      afterQty,
      ...(unitCost !== undefined ? { unitCost } : {}),
      referenceType: dto.referenceType,
      referenceId: dto.referenceId,
      remark: dto.remark,
    };

    const [created] = await this.movementRepository.createStockMovement(
      movement,
      user,
      session,
    );
    return created._id.toString();
  }

  private async validateCreateStock(productId: string) {
    const exists = await this.stocksRepository.existsByProductId(productId);

    if (exists) {
      throw new BusinessException('4001', 'Stock already exists');
    }
  }

  private async validateAvailableStock(
    productId: string,
    quantity: number,
    session?: ClientSession,
  ) {
    const stock = await this.ensureStockExists(productId, session);

    const available = stock.quantity - stock.reserved;

    if (available < quantity) {
      throw new BusinessException('4002', 'Insufficient stock');
    }

    return stock;
  }

  private async ensureStockExists(productId: string, session?: ClientSession) {
    const stock = await this.stocksRepository.getByProductId(
      productId,
      session,
    );

    if (!stock) {
      throw new BusinessException('4040', 'Stock not found');
    }

    return stock;
  }

  private mapStockResponse(stock: IStockManagementResponse) {
    const { averageCost: _averageCost, ...publicStock } = stock;
    const available = stock.quantity - stock.reserved;

    return {
      ...publicStock,
      available,
      status:
        available <= 0
          ? EStockStatus.OUT
          : available <= stock.minStock
            ? EStockStatus.LOW
            : EStockStatus.NORMAL,
    };
  }
}
