import { Inject, Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession, Connection } from 'mongoose';

import { AuthUser } from 'src/types/user.type';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { DocumentNoService } from 'src/common/services/document-no.service';

import { WorkOrderService } from 'src/routes/work-order/services/work-order.service';
import { TaskService } from 'src/routes/task/services/task.service';
import { StockManagementService } from 'src/routes/stock-management/services/stock-management.service';

import { EDocumentType } from 'src/common/enums/document-type.enum';
import { EStockReferenceType } from 'src/routes/stock-management/enums/stock.enum';

import { EPartIssueReason, EPartIssueStatus } from '../enums/part-issue.enum';
import { EWorkOrderStatus } from 'src/routes/work-order/enums/work-order.enum';

import { PartIssueRepository } from 'src/repository/part-issue/part-issue.repository';
import { QuotationRepository } from 'src/repository/quotation/quotation.repository';
import { InvoiceRepository } from 'src/repository/invoice/invoice.repository';
import { toCancelledItems } from '../utils/part-issue-items.util';
import {
  EQuotationItemType,
  EQuotationStatus,
} from 'src/routes/quotation/enums/quotation.enum';

import {
  CreatePartIssueDto,
  GetPartIssueWithPaginationDto,
  IssuePartIssueDto,
  CancelPartIssueDto,
  ReturnPartIssueDto,
} from '../dtos/part-issue.dto';

import { IIssuePartIssueItemRequest } from '../interfaces/part-issue.interface';
import { SortCriterial } from 'src/common/pipes/parse-sort.pipe';
import { getPagination } from 'src/common/utils/pagination.util';
import { AccountingService } from 'src/routes/accounting/services/accounting.service';
import { multiplyMoney, sumMoney } from 'src/common/utils/money.util';
import { EUserRole } from 'src/common/dto/roles.enum';
import { ProductsRepository } from 'src/repository/products/products.repository';
import { IProductSnapshot } from 'src/routes/products/interfaces/products.interface';

/** What createIssue needs once the request has been checked. */
interface IValidatedPartIssue {
  billingExempt: boolean;
  quotation?: { quotationNo: string };
  products: Map<string, IProductSnapshot>;
  /** Quoted unit price by product id; empty for billing-exempt work. */
  quotedUnitPrices: Map<string, number>;
}

@Injectable()
export class PartIssueService {
  constructor(
    @InjectConnection('autoservice')
    private readonly connection: Connection,

    @Inject(PartIssueRepository)
    private readonly partIssueRepository: PartIssueRepository,

    @Inject(QuotationRepository)
    private readonly quotationRepository: QuotationRepository,

    @Inject(StockManagementService)
    private readonly stockManagementService: StockManagementService,

    @Inject(WorkOrderService)
    private readonly workOrderService: WorkOrderService,

    @Inject(TaskService)
    private readonly taskService: TaskService,

    @Inject(DocumentNoService)
    private readonly documentNoService: DocumentNoService,
    @Inject(AccountingService)
    private readonly accountingService: AccountingService,
    @Inject(InvoiceRepository)
    private readonly invoiceRepository: InvoiceRepository,
    @Inject(ProductsRepository)
    private readonly productsRepository: ProductsRepository,
  ) {}

  // ============================================================
  // GET LIST
  // ============================================================

  async getIssuesWithPagination(
    query: GetPartIssueWithPaginationDto,
    sortBy: SortCriterial,
  ) {
    const { page, limit, skip } = getPagination(query);

    return this.partIssueRepository.findAllWithPaginated(
      { page, limit, skip },
      query,
      sortBy ?? { createdAt: 'desc' },
    );
  }

  // ============================================================
  // CREATE
  // ============================================================

  /**
   * Create Part Issue
   *
   * ยังไม่ Reserve
   * ยังไม่ตัด Stock
   */
  async createIssue(payload: CreatePartIssueDto, user: AuthUser) {
    const session = await this.connection.startSession();
    try {
      let issue: Awaited<ReturnType<typeof this.createIssueInSession>>;
      await session.withTransaction(async () => {
        issue = await this.createIssueInSession(payload, user, session);
      });
      return issue!;
    } finally {
      await session.endSession();
    }
  }

  /**
   * Validation and insert share one transaction that first bumps the work
   * order (F-021): two requests for the last quoted units cannot both pass.
   */
  private async createIssueInSession(
    payload: CreatePartIssueDto,
    user: AuthUser,
    session: ClientSession,
  ) {
    const validated = await this.validateCreateIssue(payload, user, session);
    const { quotation } = validated;
    const issueNo = await this.documentNoService.generate(
      EDocumentType.PART_ISSUE,
    );
    const issue = await this.partIssueRepository.createPartIssue(
      {
        issueNo,
        workOrderNo: payload.workOrderNo,
        taskNo: payload.taskNo,
        ...(quotation
          ? {
              quotationId: payload.quotationId,
              quotationNo: quotation.quotationNo,
            }
          : {}),
        // sku, name and price come from the catalogue and the quotation, never
        // from the request: the name ends up on the tax invoice (F-020).
        items: payload.items.map((item) => {
          const product = validated.products.get(item.productId)!;
          return {
            productId: item.productId,
            sku: product.sku,
            productName: product.name,
            requestedQty: item.requestedQty,
            reservedQty: 0,
            issuedQty: 0,
            returnedQty: 0,
            reason: item.reason,
            isAdditionalCharge: item.isAdditionalCharge,
            unitPrice: this.resolveIssueUnitPrice(item, validated),
            remark: item.remark,
          };
        }),
        requestedBy: user.publicId,
        requestedByName: user.publicId,
        requestedAt: new Date(),
        remark: payload.remark,
      },
      user,
      session,
    );

    if (!issue) {
      throw new BusinessException('5001', 'Failed to create part issue');
    }
    return issue;
  }

  // ============================================================
  // RESERVE
  // ============================================================

  /**
   * Reserve Stock
   *
   * Stock:
   * quantity  = ไม่เปลี่ยน
   * reserved  = เพิ่ม
   *
   * PartIssue:
   * reservedQty = เพิ่ม
   */
  async reserve(issueNo: string, user: AuthUser) {
    const session = await this.connection.startSession();

    try {
      let result;

      await session.withTransaction(async () => {
        const issue = await this.partIssueRepository.getPartIssueByIssueNo(
          issueNo,
          session,
        );

        if (!issue) {
          throw new BusinessException('4040', 'Part issue not found');
        }

        const workOrder = await this.workOrderService.getWorkOrderByNo(
          issue.workOrderNo,
          session,
        );
        await this.assertExistingIssueCanContinue(workOrder, issue);
        this.validateCanReserve(issue.status);
        const updatedItems = issue.items.map((item) => ({
          productId: item.productId.toString(),
          sku: item.sku,
          productName: item.productName,
          requestedQty: item.requestedQty,
          reservedQty: item.reservedQty,
          issuedQty: item.issuedQty,
          returnedQty: item.returnedQty ?? 0,
          reason: item.reason,
          isAdditionalCharge: item.isAdditionalCharge,
          unitPrice: item.unitPrice,
          remark: item.remark,
        }));

        for (const item of updatedItems) {
          const remainingQty =
            item.requestedQty - item.reservedQty - item.issuedQty;

          if (remainingQty <= 0) {
            continue;
          }

          await this.stockManagementService.reserveStock(
            item.productId,
            {
              quantity: remainingQty,
              referenceType: EStockReferenceType.PART_ISSUE,
              referenceId: issue.issueNo,
              remark: `Reserve for ${issue.workOrderNo}${
                issue.taskNo ? `/${issue.taskNo}` : ''
              }`,
            },
            user,
            session,
          );

          item.reservedQty += remainingQty;
        }

        const allReserved = updatedItems.every(
          (item) => item.reservedQty + item.issuedQty >= item.requestedQty,
        );

        const status = allReserved
          ? EPartIssueStatus.RESERVED
          : EPartIssueStatus.PARTIAL;

        result = await this.partIssueRepository.updateItems(
          issueNo,
          {
            items: updatedItems,
            status,
            updatedBy: user.publicId,
          },
          session,
        );

        if (!result) {
          throw new BusinessException('5002', 'Failed to reserve part issue');
        }
      });

      return result;
    } finally {
      await session.endSession();
    }
  }

  async reserveItemQuantity(
    issueNo: string,
    productId: string,
    quantity: number,
    user: AuthUser,
    session: ClientSession,
  ) {
    const issue = await this.partIssueRepository.getPartIssueByIssueNo(
      issueNo,
      session,
    );
    if (!issue) throw new BusinessException('4040', 'Part issue not found');

    const workOrder = await this.workOrderService.getWorkOrderByNo(
      issue.workOrderNo,
      session,
    );
    await this.assertExistingIssueCanContinue(workOrder, issue);
    this.validateCanReserve(issue.status);

    const items = issue.items.map((item) => ({
      productId: item.productId.toString(),
      sku: item.sku,
      productName: item.productName,
      requestedQty: item.requestedQty,
      reservedQty: item.reservedQty,
      issuedQty: item.issuedQty,
      returnedQty: item.returnedQty ?? 0,
      reason: item.reason,
      isAdditionalCharge: item.isAdditionalCharge,
      unitPrice: item.unitPrice,
      remark: item.remark,
    }));
    const item = items.find((candidate) => candidate.productId === productId);
    const remainingQty = item
      ? item.requestedQty - item.reservedQty - item.issuedQty
      : 0;
    if (
      !item ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > remainingQty
    ) {
      throw new BusinessException(
        '4090',
        'Part issue quantity changed; reload and retry allocation',
      );
    }

    await this.stockManagementService.reserveStock(
      productId,
      {
        quantity,
        referenceType: EStockReferenceType.PART_ISSUE,
        referenceId: issue.issueNo,
        remark: `Allocated for ${issue.workOrderNo}/${issue.taskNo}`,
      },
      user,
      session,
    );
    item.reservedQty += quantity;
    const status = items.every(
      (line) => line.reservedQty + line.issuedQty >= line.requestedQty,
    )
      ? EPartIssueStatus.RESERVED
      : EPartIssueStatus.PARTIAL;
    const updated = await this.partIssueRepository.updateItems(
      issueNo,
      {
        items,
        status,
        updatedBy: user.publicId,
      },
      session,
    );
    if (!updated)
      throw new BusinessException(
        '4090',
        'Part issue changed; reload and retry allocation',
      );
    return updated;
  }

  // ============================================================
  // ISSUE
  // ============================================================

  /**
   * Issue / Consume Stock
   *
   * ใช้เฉพาะ Stock ที่ถูก Reserve แล้ว
   *
   * Stock:
   * quantity ↓
   * reserved ↓
   *
   * PartIssue:
   * reservedQty ↓
   * issuedQty ↑
   */
  async issue(issueNo: string, payload: IssuePartIssueDto, user: AuthUser) {
    const session = await this.connection.startSession();

    try {
      let result;

      await session.withTransaction(async () => {
        const issue = await this.partIssueRepository.getPartIssueByIssueNo(
          issueNo,
          session,
        );

        if (!issue) {
          throw new BusinessException('4040', 'Part issue not found');
        }

        const workOrder = await this.workOrderService.getWorkOrderByNo(
          issue.workOrderNo,
          session,
        );
        await this.assertExistingIssueCanContinue(workOrder, issue);
        this.validateCanIssue(issue.status);
        this.validateIssueItems(issue.items, payload.items);
        const updatedItems = issue.items.map((issueItem) => {
          const issuedItem = payload.items.find(
            (item) => item.productId === issueItem.productId.toString(),
          );

          if (!issuedItem) {
            return {
              productId: issueItem.productId.toString(),
              sku: issueItem.sku,
              productName: issueItem.productName,
              requestedQty: issueItem.requestedQty,
              reservedQty: issueItem.reservedQty,
              issuedQty: issueItem.issuedQty,
              returnedQty: issueItem.returnedQty ?? 0,
              reason: issueItem.reason,
              isAdditionalCharge: issueItem.isAdditionalCharge,
              unitPrice: issueItem.unitPrice,
              remark: issueItem.remark,
            };
          }

          return {
            productId: issueItem.productId.toString(),
            sku: issueItem.sku,
            productName: issueItem.productName,
            requestedQty: issueItem.requestedQty,
            reservedQty: issueItem.reservedQty - issuedItem.issuedQty,
            issuedQty: issueItem.issuedQty + issuedItem.issuedQty,
            returnedQty: issueItem.returnedQty ?? 0,
            reason: issueItem.reason,
            isAdditionalCharge: issueItem.isAdditionalCharge,
            unitPrice: issueItem.unitPrice,
            remark: issuedItem.remark ?? issueItem.remark,
          };
        });

        /**
         * Consume Reserved Stock
         *
         * ไม่ต้อง release reservation ซ้ำ
         */
        const issueCosts: number[] = [];
        for (const item of payload.items) {
          const movement =
            await this.stockManagementService.consumeReservedStock(
              item.productId,
              {
                quantity: item.issuedQty,
                referenceType: EStockReferenceType.PART_ISSUE,
                referenceId: issue.issueNo,
                remark:
                  item.remark ??
                  payload.remark ??
                  `Issue for ${issue.workOrderNo}${
                    issue.taskNo ? `/${issue.taskNo}` : ''
                  }`,
              },
              user,
              session,
            );
          issueCosts.push(multiplyMoney(movement.unitCost, item.issuedQty));
        }

        const allIssued = updatedItems.every(
          (item) => item.issuedQty >= item.requestedQty,
        );
        const hasIssued = updatedItems.some((item) => item.issuedQty > 0);
        const hasReserved = updatedItems.some((item) => item.reservedQty > 0);
        let status: EPartIssueStatus;

        if (allIssued) {
          status = EPartIssueStatus.ISSUED;
        } else if (hasIssued) {
          status = EPartIssueStatus.PARTIAL;
        } else if (hasReserved) {
          status = EPartIssueStatus.RESERVED;
        } else {
          status = EPartIssueStatus.REQUESTED;
        }

        result = await this.partIssueRepository.updateItems(
          issueNo,
          {
            items: updatedItems,
            status,
            updatedBy: user.publicId,
          },
          session,
        );

        if (!result) {
          throw new BusinessException('5002', 'Failed to issue part');
        }
        const amount = sumMoney(issueCosts);
        if (amount > 0) {
          const issuedCount = updatedItems.reduce(
            (sum, item) => sum + item.issuedQty,
            0,
          );
          await this.accountingService.postSource(
            {
              date: new Date(),
              description: `Part issue ${issueNo}`,
              sourceType: 'PART_ISSUE_COST',
              sourceId: `${issueNo}:${issuedCount}`,
              createdBy: user.publicId,
              lines: [
                { accountCode: '5100', debit: amount, credit: 0 },
                { accountCode: '1300', debit: 0, credit: amount },
              ],
            },
            session,
          );
        }
      });

      return result;
    } finally {
      await session.endSession();
    }
  }

  async returnIssuedParts(
    issueNo: string,
    payload: ReturnPartIssueDto,
    user: AuthUser,
  ) {
    if (user.role !== EUserRole.StockController) {
      throw new BusinessException(
        '4030',
        'Only stock controller can return issued parts',
      );
    }
    if (
      new Set(payload.items.map((item) => item.productId)).size !==
      payload.items.length
    ) {
      throw new BusinessException(
        '4001',
        'Duplicate product in return request',
      );
    }

    const session = await this.connection.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        const issue = await this.partIssueRepository.getPartIssueByIssueNo(
          issueNo,
          session,
        );
        if (!issue) throw new BusinessException('4040', 'Part issue not found');
        await this.assertWorkOrderNotInvoiced(issue.workOrderNo, session);
        const updatedItems = issue.items.map((item) => ({
          productId: item.productId.toString(),
          sku: item.sku,
          productName: item.productName,
          requestedQty: item.requestedQty,
          reservedQty: item.reservedQty,
          issuedQty: item.issuedQty,
          returnedQty: item.returnedQty ?? 0,
          reason: item.reason,
          isAdditionalCharge: item.isAdditionalCharge,
          unitPrice: item.unitPrice,
          remark: item.remark,
        }));

        for (const requestedReturn of payload.items) {
          if (
            !Number.isInteger(requestedReturn.returnedQty) ||
            requestedReturn.returnedQty < 1
          ) {
            throw new BusinessException(
              '4001',
              'Returned quantity must be a positive whole number',
            );
          }
          const line = updatedItems.find(
            (item) => item.productId === requestedReturn.productId,
          );
          if (!line)
            throw new BusinessException(
              '4001',
              'Product is not part of this part issue',
            );
          const returnableQuantity = line.issuedQty - (line.returnedQty ?? 0);
          if (requestedReturn.returnedQty > returnableQuantity) {
            throw new BusinessException(
              '4001',
              'Returned quantity exceeds the unreturned issued quantity',
            );
          }

          await this.stockManagementService.returnPartIssueStock(
            requestedReturn.productId,
            {
              quantity: requestedReturn.returnedQty,
              referenceType: EStockReferenceType.PART_ISSUE,
              referenceId: issue.issueNo,
              remark:
                requestedReturn.remark?.trim() ||
                payload.remark?.trim() ||
                `Return from ${issue.workOrderNo}/${issue.taskNo}`,
            },
            user,
            session,
          );
          line.returnedQty =
            (line.returnedQty ?? 0) + requestedReturn.returnedQty;
        }

        result = await this.partIssueRepository.updateItems(
          issueNo,
          {
            items: updatedItems,
            status: issue.status,
            updatedBy: user.publicId,
          },
          session,
        );
        if (!result)
          throw new BusinessException(
            '4090',
            'Part issue changed; refresh and retry the return',
          );
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  /**
   * The invoice is built from issued quantities, so a return after invoicing
   * would change stock and cost without changing what the customer was billed.
   * Such returns must wait for the invoice to be voided (or a credit note).
   */
  private async assertWorkOrderNotInvoiced(
    workOrderNo: string,
    session: ClientSession,
  ): Promise<void> {
    const invoice = await this.invoiceRepository.findByWorkOrderNo(
      workOrderNo,
      session,
    );
    if (invoice) {
      throw new BusinessException(
        '4001',
        'Parts cannot be returned after the work order has been invoiced',
      );
    }
  }

  // ============================================================
  // GET DETAIL
  // ============================================================

  async getIssueByNo(issueNo: string) {
    const issue = await this.partIssueRepository.getPartIssueByIssueNo(issueNo);

    if (!issue) {
      throw new BusinessException('4040', 'Part issue not found');
    }

    return issue;
  }

  async getQuotationPartAvailability(
    quotationId: string,
    session?: ClientSession,
  ) {
    const quotation = await this.quotationRepository.getQuotationById(
      quotationId,
      session,
    );
    if (!quotation) throw new BusinessException('4042', 'Quotation not found');
    if (quotation.status !== EQuotationStatus.APPROVED) {
      throw new BusinessException(
        '4006',
        'Quotation must be approved before requesting parts',
      );
    }

    const quotationWorkOrder = quotation.workOrderId as any;
    const workOrderNo = quotationWorkOrder?.workOrderNo;
    if (!workOrderNo) {
      throw new BusinessException('4007', 'Quotation work order is missing');
    }
    const issues = await this.partIssueRepository.getPartIssueByWorkOrderNo(
      workOrderNo,
      session,
    );
    const usage = new Map<
      string,
      {
        requestedQty: number;
        reservedQty: number;
        issuedQty: number;
        returnedQty: number;
      }
    >();
    for (const issue of issues) {
      const isCancelled = issue.status === EPartIssueStatus.CANCELLED;
      for (const item of issue.items) {
        // A complimentary additional part is deliberately outside the quoted
        // quantity. It is neither billed nor deducted from quoted availability.
        if (
          item.reason === EPartIssueReason.ADDITIONAL &&
          !item.isAdditionalCharge
        ) {
          continue;
        }

        const productId = item.productId.toString();
        const totals = usage.get(productId) ?? {
          requestedQty: 0,
          reservedQty: 0,
          issuedQty: 0,
          returnedQty: 0,
        };
        // Cancellation releases the unissued request, but already-issued
        // quantities still consume the approved quotation and must be billed.
        totals.requestedQty += isCancelled ? item.issuedQty : item.requestedQty;
        totals.reservedQty += isCancelled ? 0 : item.reservedQty;
        totals.issuedQty += item.issuedQty;
        totals.returnedQty += item.returnedQty ?? 0;
        usage.set(productId, totals);
      }
    }

    const quotedParts = new Map<
      string,
      {
        productId: string;
        sku?: string;
        productName: string;
        quotationQty: number;
        unitPrice: number;
      }
    >();
    for (const item of quotation.items) {
      if (item.itemType !== EQuotationItemType.PART || !item.productId)
        continue;
      const productId = item.productId.toString();
      const existing = quotedParts.get(productId);
      quotedParts.set(
        productId,
        existing
          ? {
              ...existing,
              quotationQty: existing.quotationQty + Number(item.quantity),
            }
          : {
              productId,
              sku: item.sku,
              productName: item.description,
              quotationQty: Number(item.quantity),
              unitPrice: item.unitPrice,
            },
      );
    }
    const items = Array.from(quotedParts.values()).map((item) => {
      const totals = usage.get(item.productId) ?? {
        requestedQty: 0,
        reservedQty: 0,
        issuedQty: 0,
        returnedQty: 0,
      };
      // Returned parts are not billed, so they free up quoted quantity again.
      const consumedQty = totals.requestedQty - totals.returnedQty;
      return {
        ...item,
        requestedQty: totals.requestedQty,
        reservedQty: totals.reservedQty,
        issuedQty: totals.issuedQty,
        returnedQty: totals.returnedQty,
        availableQty: Math.max(0, item.quotationQty - consumedQty),
      };
    });

    return { quotationId, quotationNo: quotation.quotationNo, items };
  }

  // ============================================================
  // CANCEL
  // ============================================================

  /**
   * Cancel Part Issue
   *
   * ถ้ามี reservedQty:
   * release reservation ก่อน
   *
   * จากนั้น:
   * reservedQty = 0
   * status = CANCELLED
   */
  async cancel(issueNo: string, payload: CancelPartIssueDto, user: AuthUser) {
    const session = await this.connection.startSession();

    try {
      let result;

      await session.withTransaction(async () => {
        const issue = await this.partIssueRepository.getPartIssueByIssueNo(
          issueNo,
          session,
        );

        if (!issue) {
          throw new BusinessException('4040', 'Part issue not found');
        }

        if (issue.status === EPartIssueStatus.ISSUED) {
          throw new BusinessException(
            '4001',
            'Issued part cannot be cancelled',
          );
        }

        if (issue.status === EPartIssueStatus.CANCELLED) {
          throw new BusinessException('4001', 'Part issue already cancelled');
        }

        /**
         * Release reservation ที่เหลือ
         */
        for (const item of issue.items) {
          if (item.reservedQty <= 0) {
            continue;
          }

          await this.stockManagementService.releaseReservation(
            item.productId.toString(),
            {
              quantity: item.reservedQty,
              referenceType: EStockReferenceType.PART_ISSUE,
              referenceId: issue.issueNo,
              remark:
                payload.remark ??
                'Release reservation because part issue was cancelled',
            },
            user,
            session,
          );
        }

        const updatedItems = toCancelledItems(issue.items);

        result = await this.partIssueRepository.cancel(
          issueNo,
          {
            items: updatedItems,
            remark: payload.remark,
            updatedBy: user.publicId,
          },
          session,
        );

        if (!result) {
          throw new BusinessException('5004', 'Failed to cancel part issue');
        }
      });

      return result;
    } finally {
      await session.endSession();
    }
  }

  // ============================================================
  // VALIDATION
  // ============================================================

  private async validateCreateIssue(
    payload: CreatePartIssueDto,
    user: AuthUser,
    session: ClientSession,
  ): Promise<IValidatedPartIssue> {
    /**
     * Work Order
     */
    const workOrder = await this.workOrderService.getWorkOrderByNo(
      payload.workOrderNo,
      session,
    );

    if (!workOrder) {
      throw new BusinessException('4040', 'Work Order not found');
    }
    await this.workOrderService.lockForPartIssue(
      String(workOrder._id),
      session,
    );
    this.assertWorkOrderCanReceiveParts(workOrder, payload.quotationId);

    /**
     * Task
     */
    if (payload.taskNo) {
      // A mechanic may request parts only for a task assigned to them (F-062).
      const task = await this.taskService.getTaskForUser(payload.taskNo, user);

      if (!task) {
        throw new BusinessException('4041', 'Task not found');
      }

      if (task.workOrderNo !== payload.workOrderNo) {
        throw new BusinessException(
          '4001',
          'Task does not belong to Work Order',
        );
      }
    }

    /**
     * Items
     */
    if (!payload.items || payload.items.length === 0) {
      throw new BusinessException(
        '4002',
        'Part issue must contain at least one item',
      );
    }
    const productIds = payload.items.map((item) => item.productId);
    if (new Set(productIds).size !== productIds.length) {
      throw new BusinessException(
        '4002',
        'Duplicate product is not allowed in part issue',
      );
    }
    const products = await this.findIssuableProducts(productIds, session);
    const skuOf = (productId: string) => products.get(productId)!.sku;

    if (workOrder.billingExempt === true) {
      if (payload.items.some((item) => item.isAdditionalCharge)) {
        throw new BusinessException(
          '4001',
          'Warranty part issues cannot be charged to the customer',
        );
      }
      return {
        billingExempt: true,
        quotation: undefined,
        products,
        quotedUnitPrices: new Map(),
      };
    }

    if (!payload.quotationId) {
      throw new BusinessException(
        '4001',
        'Approved quotation is required for part issues',
      );
    }
    const quotation = await this.quotationRepository.getQuotationById(
      payload.quotationId,
      session,
    );
    if (!quotation) throw new BusinessException('4042', 'Quotation not found');
    const quotationWorkOrder = quotation.workOrderId as any;
    if (
      (quotationWorkOrder?._id ?? quotationWorkOrder).toString() !==
      workOrder._id.toString()
    ) {
      throw new BusinessException(
        '4007',
        'Quotation does not belong to Work Order',
      );
    }
    const availability = await this.getQuotationPartAvailability(
      payload.quotationId,
      session,
    );
    const availableByProduct = new Map(
      availability.items.map((item) => [item.productId, item]),
    );
    for (const item of payload.items) {
      const isComplimentaryAdditional =
        item.reason === EPartIssueReason.ADDITIONAL && !item.isAdditionalCharge;
      if (isComplimentaryAdditional) continue;
      const available = availableByProduct.get(item.productId);
      if (!available)
        throw new BusinessException(
          '4008',
          `Product ${skuOf(item.productId)} is not in quotation`,
        );
      if (item.requestedQty > available.availableQty) {
        throw new BusinessException(
          '4009',
          `Requested quantity exceeds quotation remaining quantity for ${skuOf(item.productId)}`,
        );
      }
    }
    return {
      billingExempt: false,
      quotation,
      products,
      quotedUnitPrices: new Map(
        availability.items.map((item) => [item.productId, item.unitPrice]),
      ),
    };
  }

  private async findIssuableProducts(
    productIds: string[],
    session: ClientSession,
  ): Promise<Map<string, IProductSnapshot>> {
    const products = await this.productsRepository.getProductSnapshotsByIds(
      productIds,
      session,
    );
    const missing = productIds.find((productId) => !products.has(productId));
    if (missing) {
      throw new BusinessException('4040', `Product ${missing} not found`);
    }
    return products;
  }

  /**
   * Charged lines use the quoted price, the one the invoice bills. Warranty
   * work and complimentary extras are not billed, so they record 0.
   */
  private resolveIssueUnitPrice(
    item: CreatePartIssueDto['items'][number],
    validated: IValidatedPartIssue,
  ): number {
    const isComplimentaryAdditional =
      item.reason === EPartIssueReason.ADDITIONAL && !item.isAdditionalCharge;
    if (validated.billingExempt || isComplimentaryAdditional) return 0;
    return validated.quotedUnitPrices.get(item.productId) ?? 0;
  }

  private assertWorkOrderCanReceiveParts(
    workOrder: any,
    quotationId?: string,
  ): void {
    if (
      workOrder.status === EWorkOrderStatus.COMPLETED ||
      workOrder.status === EWorkOrderStatus.CANCELLED
    ) {
      throw new BusinessException(
        '4001',
        'Parts cannot be issued to a completed or cancelled work order',
      );
    }
    if (workOrder.invoiceId) {
      throw new BusinessException(
        '4001',
        'Parts cannot be issued after an invoice has been created',
      );
    }

    if (workOrder.billingExempt === true) return;
    if (!quotationId) {
      throw new BusinessException(
        '4001',
        'Approved quotation is required for part issues',
      );
    }

    const rawCurrentQuotationId = workOrder.currentQuotationId as unknown;
    const currentQuotationId =
      rawCurrentQuotationId &&
      typeof rawCurrentQuotationId === 'object' &&
      '_id' in rawCurrentQuotationId
        ? String((rawCurrentQuotationId as Record<string, unknown>)['_id'])
        : String(rawCurrentQuotationId ?? '');
    if (currentQuotationId !== quotationId) {
      throw new BusinessException(
        '4001',
        'Part issue must use the current approved quotation',
      );
    }
  }

  private async assertExistingIssueCanContinue(
    workOrder: any,
    issue: any,
  ): Promise<void> {
    const issueQuotationId = issue.quotationId?.toString();
    const currentQuotationId = workOrder.currentQuotationId?.toString();
    if (workOrder.billingExempt || issueQuotationId === currentQuotationId) {
      this.assertWorkOrderCanReceiveParts(workOrder, issueQuotationId);
      return;
    }
    if (!issueQuotationId || !currentQuotationId) {
      throw new BusinessException(
        '4001',
        'Approved quotation is required for part issues',
      );
    }
    this.assertWorkOrderCanReceiveParts(workOrder, currentQuotationId);
    const availability =
      await this.getQuotationPartAvailability(currentQuotationId);
    const quotedParts = new Map(
      availability.items.map((item) => [item.productId, item]),
    );
    for (const item of issue.items) {
      if (
        item.reason === EPartIssueReason.ADDITIONAL &&
        !item.isAdditionalCharge
      )
        continue;
      const quoted = quotedParts.get(item.productId.toString());
      if (!quoted || quoted.requestedQty > quoted.quotationQty) {
        throw new BusinessException(
          '4009',
          `Existing part issue no longer fits the current quotation for ${item.sku}`,
        );
      }
    }
  }

  private validateCanReserve(status: EPartIssueStatus) {
    if (status === EPartIssueStatus.ISSUED) {
      throw new BusinessException('4001', 'Part issue already fully issued');
    }

    if (status === EPartIssueStatus.CANCELLED) {
      throw new BusinessException(
        '4001',
        'Cancelled part issue cannot be reserved',
      );
    }
  }

  private validateCanIssue(status: EPartIssueStatus) {
    if (status === EPartIssueStatus.ISSUED) {
      throw new BusinessException('4001', 'Part issue already fully issued');
    }

    if (status === EPartIssueStatus.CANCELLED) {
      throw new BusinessException(
        '4001',
        'Cancelled part issue cannot be issued',
      );
    }
  }

  private validateIssueItems(
    issueItems: any[],
    requestedItems: IIssuePartIssueItemRequest[],
  ) {
    if (!requestedItems?.length) {
      throw new BusinessException('4002', 'Issue items are required');
    }

    /**
     * Duplicate product
     */
    const productIds = requestedItems.map((item) => item.productId);

    if (new Set(productIds).size !== productIds.length) {
      throw new BusinessException('4002', 'Duplicate product is not allowed');
    }

    for (const item of requestedItems) {
      const issueItem = issueItems.find(
        (x) => x.productId.toString() === item.productId,
      );

      if (!issueItem) {
        throw new BusinessException(
          '4002',
          `Product ${item.productId} is not part of this issue`,
        );
      }

      if (!Number.isInteger(item.issuedQty) || item.issuedQty <= 0) {
        throw new BusinessException(
          '4003',
          'Issued quantity must be greater than 0',
        );
      }

      /**
       * ต้องจ่ายจากของที่ reserve เท่านั้น
       */
      if (item.issuedQty > issueItem.reservedQty) {
        throw new BusinessException(
          '4003',
          `Issued quantity cannot exceed reserved quantity for ${issueItem.sku}`,
        );
      }
    }
  }
}
