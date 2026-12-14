import { Inject, Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { EDocumentType } from 'src/common/enums/document-type.enum';
import { BusinessException } from 'src/common/exceptions/business.exception';
import {
  multiplyMoney,
  sumMoney,
  toMinorUnits,
} from 'src/common/utils/money.util';
import { DocumentNoService } from 'src/common/services/document-no.service';
import { ProductsRepository } from 'src/repository/products/products.repository';
import { PurchaseOrderRepository } from 'src/repository/purchase-order/purchase-order.repository';
import {
  PurchaseOrderEntity,
  PurchaseOrderReceiptAllocation,
} from 'src/repository/purchase-order/purchase-order.schema';
import { PartIssueRepository } from 'src/repository/part-issue/part-issue.repository';
import { PartIssueService } from 'src/routes/part-issue/services/part-issue.service';
import { SupplierRepository } from 'src/repository/supplier/supplier.repository';
import { EStockReferenceType } from 'src/routes/stock-management/enums/stock.enum';
import { StockManagementService } from 'src/routes/stock-management/services/stock-management.service';
import { AuthUser } from 'src/types/user.type';
import {
  CreatePurchaseOrderDto,
  CreateSupplierDto,
  PayPurchaseOrderDto,
  PurchaseOrderListQueryDto,
  ReceivePurchaseOrderDto,
} from '../dtos/purchase-order.dto';
import { getPagination } from 'src/common/utils/pagination.util';
import { AccountingService } from '../../accounting/services/accounting.service';
import { EPaymentMethod } from '../../billing/enums/billing.enum';
import { EUserRole } from 'src/common/dto/roles.enum';

@Injectable()
export class PurchaseOrderService {
  constructor(
    @Inject(SupplierRepository) private readonly suppliers: SupplierRepository,
    @Inject(PurchaseOrderRepository)
    private readonly orders: PurchaseOrderRepository,
    @Inject(ProductsRepository) private readonly products: ProductsRepository,
    @Inject(DocumentNoService) private readonly documentNo: DocumentNoService,
    @Inject(StockManagementService)
    private readonly stock: StockManagementService,
    @Inject(AccountingService) private readonly accounting: AccountingService,
    @Inject(PartIssueRepository)
    private readonly partIssues: PartIssueRepository,
    @Inject(PartIssueService)
    private readonly partIssueService: PartIssueService,
  ) {}

  async createSupplier(dto: CreateSupplierDto, user: AuthUser) {
    this.requireRole(user, [EUserRole.StockController]);
    return this.suppliers.create({
      ...dto,
      name: dto.name.trim(),
      createdBy: user.publicId,
    });
  }

  listSuppliers(user: AuthUser) {
    this.requireRole(user, [
      EUserRole.SystemOwner,
      EUserRole.Admin,
      EUserRole.Manager,
      EUserRole.Accountant,
      EUserRole.StockController,
    ]);
    return this.suppliers.list();
  }

  async createOrder(dto: CreatePurchaseOrderDto, user: AuthUser) {
    this.requireRole(user, [EUserRole.StockController]);
    const supplier = await this.suppliers.findActive(dto.supplierId);
    if (!supplier) throw new BusinessException('4040', 'Supplier not found');
    const ids = dto.items.map((item) => item.productId);
    if (new Set(ids).size !== ids.length) {
      throw new BusinessException(
        '4001',
        'Duplicate product in purchase order',
      );
    }
    const products = await Promise.all(
      ids.map((id) => this.products.getProductById(id)),
    );
    if (products.some((product) => !product)) {
      throw new BusinessException('4040', 'Product not found');
    }
    const items = dto.items.map((item, index) => ({
      productId: new Types.ObjectId(item.productId),
      sku: products[index]!.sku,
      description: products[index]!.name,
      quantity: item.quantity,
      receivedQuantity: 0,
      unitCost: item.unitCost,
    }));
    const subtotal = sumMoney(
      items.map((item) => multiplyMoney(item.unitCost, item.quantity)),
    );
    const data: PurchaseOrderEntity = {
      poNo: await this.documentNo.generate(EDocumentType.PURCHASE_ORDER),
      supplierId: new Types.ObjectId(dto.supplierId),
      items,
      status: 'PENDING_APPROVAL',
      subtotal,
      expectedDate: dto.expectedDate ? new Date(dto.expectedDate) : undefined,
      note: dto.note,
      createdBy: user.publicId,
      receipts: [],
      paidAmount: 0,
      payments: [],
    };
    return this.orders.create(data);
  }

  listOrders(user: AuthUser, query: PurchaseOrderListQueryDto) {
    this.requireRole(user, [
      EUserRole.SystemOwner,
      EUserRole.Admin,
      EUserRole.Manager,
      EUserRole.Accountant,
      EUserRole.StockController,
    ]);
    const { page, limit, skip } = getPagination(query);
    return this.orders.list({
      page,
      limit,
      skip,
      search: query.search,
      status: query.status,
      supplierId: query.supplierId,
    });
  }

  incomingByProduct(user: AuthUser) {
    this.requireRole(user, [
      EUserRole.SystemOwner,
      EUserRole.Admin,
      EUserRole.Manager,
      EUserRole.Accountant,
      EUserRole.StockController,
    ]);
    return this.orders.incomingByProduct();
  }

  async allocatableIssues(productId: string, user: AuthUser) {
    this.requireRole(user, [EUserRole.StockController]);
    const issues = await this.partIssues.findAllocatableByProductId(productId);
    return issues.flatMap((issue) =>
      issue.items.flatMap((item) => {
        if (String(item.productId) !== productId) return [];
        const remainingQty = Math.max(
          0,
          item.requestedQty - item.reservedQty - item.issuedQty,
        );
        if (remainingQty <= 0) return [];
        return [
          {
            issueNo: issue.issueNo,
            workOrderNo: issue.workOrderNo,
            taskNo: issue.taskNo,
            status: issue.status,
            productId,
            sku: item.sku,
            productName: item.productName,
            requestedQty: item.requestedQty,
            reservedQty: item.reservedQty,
            issuedQty: item.issuedQty,
            remainingQty,
          },
        ];
      }),
    );
  }

  async getLeadTimeReport(user: AuthUser) {
    this.requireRole(user, [
      EUserRole.SystemOwner,
      EUserRole.Admin,
      EUserRole.Manager,
      EUserRole.Accountant,
      EUserRole.StockController,
    ]);

    const now = new Date();
    const periodStart = new Date(now);
    periodStart.setUTCDate(periodStart.getUTCDate() - 365);
    const todayInBangkok = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    const startOfToday = new Date(todayInBangkok + 'T00:00:00.000+07:00');
    const [supplierStats, overdueOrders] = await Promise.all([
      this.orders.getSupplierLeadTimeStats(periodStart),
      this.orders.overdueOrders(startOfToday),
    ]);

    const toBangkokDate = (value: Date) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Bangkok',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(value);
    const dayNumber = (value: string) => Date.parse(value + 'T00:00:00.000Z');
    const suppliers = supplierStats.map((supplier) => ({
      ...supplier,
      averageLeadTimeDays: Math.round(supplier.averageLeadTimeDays * 10) / 10,
    }));

    return {
      generatedAt: now,
      periodStart,
      periodDays: 365,
      completedOrders: suppliers.reduce(
        (sum, supplier) => sum + supplier.completedOrders,
        0,
      ),
      suppliers,
      overdueOrders: overdueOrders.flatMap((order) => {
        if (!order.expectedDate) return [];
        const expectedDate = toBangkokDate(order.expectedDate);
        const remainingQuantity = order.items.reduce(
          (sum, item) =>
            sum + Math.max(0, item.quantity - item.receivedQuantity),
          0,
        );
        const supplier = order.supplierId as unknown as { name?: string };
        return [
          {
            poNo: order.poNo,
            supplierName: supplier?.name ?? 'ไม่ระบุ Supplier',
            expectedDate,
            status: order.status,
            daysOverdue: Math.floor(
              (dayNumber(todayInBangkok) - dayNumber(expectedDate)) / 86400000,
            ),
            remainingQuantity,
          },
        ];
      }),
    };
  }

  async getOrder(poNo: string, user: AuthUser) {
    this.requireRole(user, [
      EUserRole.SystemOwner,
      EUserRole.Admin,
      EUserRole.Manager,
      EUserRole.Accountant,
      EUserRole.StockController,
    ]);
    const order = await this.orders.findByNo(poNo);
    if (!order) throw new BusinessException('4040', 'Purchase order not found');
    return order;
  }

  async approve(poNo: string, user: AuthUser) {
    this.requireRole(user, [EUserRole.Admin, EUserRole.Manager]);
    const order = await this.orders.changeStatus(
      poNo,
      'PENDING_APPROVAL',
      'APPROVED',
      { approvedBy: user.publicId, approvedAt: new Date() },
    );
    if (!order)
      throw new BusinessException(
        '4090',
        'Purchase order is no longer pending',
      );
    return order;
  }

  async reject(poNo: string, reason: string, user: AuthUser) {
    this.requireRole(user, [EUserRole.Admin, EUserRole.Manager]);
    const order = await this.orders.changeStatus(
      poNo,
      'PENDING_APPROVAL',
      'REJECTED',
      {
        rejectedBy: user.publicId,
        rejectedAt: new Date(),
        rejectionReason: reason.trim(),
      },
    );
    if (!order)
      throw new BusinessException(
        '4090',
        'Purchase order is no longer pending',
      );
    return order;
  }

  async receive(poNo: string, dto: ReceivePurchaseOrderDto, user: AuthUser) {
    this.requireRole(user, [EUserRole.StockController]);
    if (dto.idempotencyKey) {
      const existing = await this.orders.findByReceiptIdempotencyKey(
        dto.idempotencyKey,
      );
      if (existing) {
        this.assertReceiptReplayMatches(existing, poNo, dto);
        return existing;
      }
    }
    const allocations = dto.allocations ?? [];
    if (
      new Set(allocations.map((allocation) => allocation.issueNo)).size !==
      allocations.length
    ) {
      throw new BusinessException('4001', 'Duplicate part issue allocation');
    }
    if (
      allocations.reduce((sum, allocation) => sum + allocation.quantity, 0) >
      dto.quantity
    ) {
      throw new BusinessException(
        '4001',
        'Allocated quantity exceeds received quantity',
      );
    }
    const session = await this.orders.startSession();
    try {
      let result: unknown;
      await session.withTransaction(async () => {
        const order = await this.orders.findByNo(poNo, session);
        if (!order)
          throw new BusinessException('4040', 'Purchase order not found');
        if (
          order.status !== 'APPROVED' &&
          order.status !== 'PARTIALLY_RECEIVED'
        ) {
          throw new BusinessException(
            '4001',
            'Purchase order is not approved for receiving',
          );
        }
        const line = order.items.find(
          (item) => String(item.productId) === dto.productId,
        );
        if (!line || dto.quantity > line.quantity - line.receivedQuantity) {
          throw new BusinessException(
            '4001',
            'Received quantity exceeds the remaining order',
          );
        }
        const receiptAllocations: PurchaseOrderReceiptAllocation[] = [];
        for (const allocation of allocations) {
          const issue = await this.partIssues.getPartIssueByIssueNo(
            allocation.issueNo,
            session,
          );
          if (!issue) {
            throw new BusinessException(
              '4090',
              `Part issue ${allocation.issueNo} is no longer available`,
            );
          }
          receiptAllocations.push({
            issueNo: allocation.issueNo,
            workOrderNo: issue.workOrderNo,
            taskNo: issue.taskNo,
            quantity: allocation.quantity,
          });
        }
        const receivedQuantity = line.receivedQuantity ?? 0;
        const nextReceivedQuantity = receivedQuantity + dto.quantity;
        const complete = order.items.every((item) => {
          const itemReceivedQuantity =
            String(item.productId) === dto.productId
              ? nextReceivedQuantity
              : (item.receivedQuantity ?? 0);
          return itemReceivedQuantity >= item.quantity;
        });
        const nextStatus = complete ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
        const updated = await this.orders.receive(
          poNo,
          dto.productId,
          dto.quantity,
          receivedQuantity,
          nextStatus,
          user.publicId,
          receiptAllocations,
          dto.idempotencyKey,
          session,
        );
        if (!updated) {
          throw new BusinessException(
            '4090',
            'Purchase order or remaining item quantity changed; reload and retry receiving',
          );
        }
        await this.stock.receiveStock(
          dto.productId,
          {
            quantity: dto.quantity,
            referenceType: EStockReferenceType.PURCHASE_ORDER,
            referenceId: poNo,
          },
          user,
          session,
          line.unitCost,
        );
        for (const allocation of allocations) {
          await this.partIssueService.reserveItemQuantity(
            allocation.issueNo,
            dto.productId,
            allocation.quantity,
            user,
            session,
          );
        }
        const receiptNo = `${poNo}:${updated.receipts.length}`;
        const amount = multiplyMoney(line.unitCost, dto.quantity);
        if (amount > 0) {
          await this.accounting.postSource(
            {
              date: new Date(),
              description: `Purchase receipt ${receiptNo}`,
              sourceType: 'PURCHASE_RECEIPT',
              sourceId: receiptNo,
              createdBy: user.publicId,
              lines: [
                { accountCode: '1300', debit: amount, credit: 0 },
                { accountCode: '2100', debit: 0, credit: amount },
              ],
            },
            session,
          );
        }
        result = updated;
      });
      return result;
    } catch (error: unknown) {
      if (dto.idempotencyKey && this.isDuplicateKey(error)) {
        const existing = await this.orders.findByReceiptIdempotencyKey(
          dto.idempotencyKey,
        );
        if (existing) {
          this.assertReceiptReplayMatches(existing, poNo, dto);
          return existing;
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async pay(poNo: string, dto: PayPurchaseOrderDto, user: AuthUser) {
    this.requireRole(user, [EUserRole.Accountant]);
    if (dto.idempotencyKey) {
      const existing = await this.orders.findByPaymentIdempotencyKey(
        dto.idempotencyKey,
      );
      if (existing) {
        this.assertPaymentReplayMatches(existing, poNo, dto);
        return existing;
      }
    }
    const session = await this.orders.startSession();
    try {
      let result: unknown;
      await session.withTransaction(async () => {
        const order = await this.orders.findByNo(poNo, session);
        if (!order)
          throw new BusinessException('4040', 'Purchase order not found');
        if (
          order.status !== 'PARTIALLY_RECEIVED' &&
          order.status !== 'RECEIVED'
        ) {
          throw new BusinessException(
            '4001',
            'Supplier payment requires received goods',
          );
        }
        const receivedValue = sumMoney(
          order.items.map((item) =>
            multiplyMoney(item.unitCost, item.receivedQuantity ?? 0),
          ),
        );
        const remainingMinorUnits =
          toMinorUnits(receivedValue) -
          toMinorUnits(Number(order.paidAmount ?? 0));
        if (toMinorUnits(dto.amount) > remainingMinorUnits) {
          throw new BusinessException(
            '4001',
            'Payment exceeds received goods value',
          );
        }
        const paymentNo = await this.documentNo.generate(EDocumentType.PAYMENT);
        result = await this.orders.addPayment(
          poNo,
          {
            paymentNo,
            idempotencyKey: dto.idempotencyKey,
            amount: dto.amount,
            method: dto.method,
            reference: dto.reference,
            paidAt: new Date(),
            paidBy: user.publicId,
          },
          session,
        );
        if (!result)
          throw new BusinessException(
            '4090',
            'Purchase order changed; retry payment',
          );
        await this.accounting.postSource(
          {
            date: new Date(),
            description: `Supplier payment ${paymentNo}`,
            sourceType: 'SUPPLIER_PAYMENT',
            sourceId: paymentNo,
            createdBy: user.publicId,
            lines: [
              { accountCode: '2100', debit: dto.amount, credit: 0 },
              {
                accountCode:
                  dto.method === EPaymentMethod.CASH ? '1000' : '1100',
                debit: 0,
                credit: dto.amount,
              },
            ],
          },
          session,
        );
      });
      return result;
    } catch (error: unknown) {
      if (dto.idempotencyKey && this.isDuplicateKey(error)) {
        const existing = await this.orders.findByPaymentIdempotencyKey(
          dto.idempotencyKey,
        );
        if (existing) {
          this.assertPaymentReplayMatches(existing, poNo, dto);
          return existing;
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  private requireRole(user: AuthUser | undefined, roles: string[]): void {
    if (!user || !roles.includes(user.role)) {
      throw new BusinessException(
        '4030',
        'Role is not allowed for purchase orders',
      );
    }
  }

  private assertReceiptReplayMatches(
    order: any,
    poNo: string,
    dto: ReceivePurchaseOrderDto,
  ): void {
    const receipt = order.receipts?.find(
      (item: { idempotencyKey?: string }) =>
        item.idempotencyKey === dto.idempotencyKey,
    );
    const requestedAllocations = (dto.allocations ?? [])
      .map((item) => `${item.issueNo}:${item.quantity}`)
      .sort();
    const recordedAllocations = (receipt?.allocations ?? [])
      .map(
        (item: { issueNo: string; quantity: number }) =>
          `${item.issueNo}:${item.quantity}`,
      )
      .sort();
    if (
      order.poNo !== poNo ||
      !receipt ||
      String(receipt.productId) !== dto.productId ||
      receipt.quantity !== dto.quantity ||
      JSON.stringify(requestedAllocations) !==
        JSON.stringify(recordedAllocations)
    ) {
      throw new BusinessException(
        '4090',
        'Idempotency key was already used for a different goods receipt',
      );
    }
  }

  private assertPaymentReplayMatches(
    order: any,
    poNo: string,
    dto: PayPurchaseOrderDto,
  ): void {
    const payment = order.payments?.find(
      (item: { idempotencyKey?: string }) =>
        item.idempotencyKey === dto.idempotencyKey,
    );
    if (
      order.poNo !== poNo ||
      !payment ||
      toMinorUnits(payment.amount) !== toMinorUnits(dto.amount) ||
      payment.method !== dto.method ||
      (payment.reference ?? undefined) !== (dto.reference ?? undefined)
    ) {
      throw new BusinessException(
        '4090',
        'Idempotency key was already used for a different supplier payment',
      );
    }
  }

  private isDuplicateKey(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    );
  }
}
