import { Inject, Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { EDocumentType } from 'src/common/enums/document-type.enum';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { DocumentNoService } from 'src/common/services/document-no.service';
import { getPagination } from 'src/common/utils/pagination.util';
import { StocksRepository } from 'src/repository/stock/stock.repository';
import { StockMovementRepository } from 'src/repository/stock-movement/stock-movement.repository';
import { StockCountRepository } from 'src/repository/stock-count/stock-count.repository';
import {
  StockCountItem,
  StockCountEntity,
} from 'src/repository/stock-count/stock-count.schema';
import { AuthUser } from 'src/types/user.type';
import { StockManagementService } from './stock-management.service';
import {
  SaveStockCountLineDto,
  StartStockCountDto,
} from '../dtos/stock-count.dto';
import { PaginationQuery } from 'src/common/dto/pagination.dto';
import { EStockReferenceType } from '../enums/stock.enum';
import { EUserRole } from 'src/common/dto/roles.enum';

@Injectable()
export class StockCountService {
  constructor(
    @Inject(StockCountRepository) private readonly counts: StockCountRepository,
    @Inject(StocksRepository) private readonly stocks: StocksRepository,
    @Inject(StockMovementRepository)
    private readonly movements: StockMovementRepository,
    @Inject(StockManagementService)
    private readonly stockManagement: StockManagementService,
    @Inject(DocumentNoService) private readonly documentNo: DocumentNoService,
  ) {}

  getCurrent(user: AuthUser) {
    this.requireRole(user, [
      EUserRole.SystemOwner,
      EUserRole.Admin,
      EUserRole.Manager,
      EUserRole.StockController,
    ]);
    return this.counts.findOpen();
  }

  list(user: AuthUser, query: PaginationQuery) {
    this.requireRole(user, [
      EUserRole.SystemOwner,
      EUserRole.Admin,
      EUserRole.Manager,
      EUserRole.StockController,
    ]);
    return this.counts.list(getPagination(query));
  }

  async getByNo(countNo: string, user: AuthUser) {
    this.requireRole(user, [
      EUserRole.SystemOwner,
      EUserRole.Admin,
      EUserRole.Manager,
      EUserRole.StockController,
    ]);
    const count = await this.counts.findByNo(countNo);
    if (!count) throw new BusinessException('4040', 'Stock count not found');
    return count;
  }

  async start(user: AuthUser, dto: StartStockCountDto) {
    this.requireRole(user, [EUserRole.StockController]);
    if (!dto.allProducts) {
      throw new BusinessException(
        '4001',
        'A full inventory count must be explicitly selected',
      );
    }

    const session = await this.stocks.startSession();
    try {
      let result: unknown;
      await session.withTransaction(async () => {
        if (await this.counts.findOpen(session)) {
          throw new BusinessException(
            '4090',
            'Another stock count is already open',
          );
        }
        const startedAt = new Date();
        const stocks = await this.stocks.getAllForStockCount(
          undefined,
          session,
        );
        if (!stocks.length) {
          throw new BusinessException(
            '4001',
            'There is no active stock to count',
          );
        }
        const data: StockCountEntity = {
          countNo: await this.documentNo.generate(EDocumentType.STOCK_COUNT),
          status: 'OPEN',
          itemCount: stocks.length,
          startedAt,
          startedBy: user.publicId,
          items: stocks.map((stock) => ({
            productId: new Types.ObjectId(stock.productId),
            sku: stock.sku,
            productName: stock.productName,
            systemQuantity: stock.quantity,
          })),
        };
        try {
          result = await this.counts.create(data, session);
        } catch (error) {
          if ((error as { code?: number })?.code === 11000) {
            throw new BusinessException(
              '4090',
              'Another stock count is already open',
            );
          }
          throw error;
        }
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  async saveLine(
    countNo: string,
    productId: string,
    dto: SaveStockCountLineDto,
    user: AuthUser,
  ) {
    this.requireRole(user, [EUserRole.StockController]);
    if (!Types.ObjectId.isValid(productId)) {
      throw new BusinessException('4001', 'Invalid product ID');
    }
    const actualQuantity =
      dto.actualQuantity === null || dto.actualQuantity === undefined
        ? null
        : dto.actualQuantity;
    const line = await this.counts.saveLine(
      countNo,
      productId,
      actualQuantity,
      dto.remark,
      user.publicId,
    );
    if (!line) {
      const count = await this.counts.findByNo(countNo);
      if (!count) throw new BusinessException('4040', 'Stock count not found');
      if (count.status !== 'OPEN')
        throw new BusinessException('4001', 'Stock count is not open');
      throw new BusinessException(
        '4040',
        'Product is not part of this stock count',
      );
    }
    return line;
  }

  async complete(countNo: string, user: AuthUser) {
    this.requireRole(user, [EUserRole.StockController]);
    const session = await this.stocks.startSession();
    try {
      let completed: unknown;
      await session.withTransaction(async () => {
        const count = await this.counts.findByNo(countNo, session);
        if (!count)
          throw new BusinessException('4040', 'Stock count not found');
        if (count.status !== 'OPEN')
          throw new BusinessException('4001', 'Stock count is not open');

        const currentStocks = await this.stocks.getAllForStockCount(
          undefined,
          session,
        );
        const currentById = new Map(
          currentStocks.map((stock) => [String(stock.productId), stock]),
        );
        if (
          currentById.size !== count.items.length ||
          count.items.some((item) => !currentById.has(String(item.productId)))
        ) {
          throw new BusinessException(
            '4090',
            'Inventory changed; cancel this count and start a new one',
          );
        }

        const completedAt = new Date();
        const completedItems: StockCountItem[] = [];
        for (const item of count.items) {
          if (
            item.actualQuantity === undefined ||
            item.actualQuantity === null ||
            !item.countedAt
          ) {
            throw new BusinessException(
              '4001',
              'Count every item before completing this session',
            );
          }

          const productId = String(item.productId);
          const current = currentById.get(productId)!;
          const movementBeforeCount = await this.movements.getNetOnHandMovement(
            productId,
            count.startedAt,
            item.countedAt,
            session,
          );
          const movementAfterCount = await this.movements.getNetOnHandMovement(
            productId,
            item.countedAt,
            completedAt,
            session,
          );
          const systemAtCount = item.systemQuantity + movementBeforeCount;
          const expectedCurrent = item.actualQuantity + movementAfterCount;
          const ledgerExpectedCurrent = systemAtCount + movementAfterCount;

          if (current.quantity !== ledgerExpectedCurrent) {
            throw new BusinessException(
              '4090',
              'Untracked stock change detected; cancel and recount this stock',
            );
          }

          const variance = item.actualQuantity - systemAtCount;
          if (variance !== 0) {
            const varianceLabel = (variance > 0 ? '+' : '') + variance;
            await this.stockManagement.adjustStockInSession(
              productId,
              {
                actualQuantity: expectedCurrent,
                referenceType: EStockReferenceType.STOCK_COUNT,
                referenceId: countNo,
                remark:
                  item.remark?.trim() ||
                  'Physical count variance ' + varianceLabel,
              },
              user,
              session,
            );
          }
          completedItems.push({ ...item, variance });
        }

        completed = await this.counts.complete(
          countNo,
          completedItems,
          user.publicId,
          completedAt,
          session,
        );
        if (!completed)
          throw new BusinessException('4090', 'Stock count changed; retry');
      });
      return completed;
    } finally {
      await session.endSession();
    }
  }

  async cancel(countNo: string, user: AuthUser) {
    this.requireRole(user, [EUserRole.StockController]);
    const count = await this.counts.cancel(countNo, user.publicId, new Date());
    if (!count)
      throw new BusinessException('4090', 'Stock count is no longer open');
    return count;
  }

  private requireRole(user: AuthUser | undefined, roles: string[]) {
    if (!user || !roles.includes(user.role)) {
      throw new BusinessException(
        '4030',
        'Role is not allowed for stock counts',
      );
    }
  }
}
