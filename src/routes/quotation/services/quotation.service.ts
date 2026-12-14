import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ClientSession, Connection, Types } from 'mongoose';
import { EDocumentType } from 'src/common/enums/document-type.enum';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { DocumentNoService } from 'src/common/services/document-no.service';
import { QuotationRepository } from 'src/repository/quotation/quotation.repository';
import { WorkOrderTaskRepository } from 'src/repository/work-order-task/work-order-task.repository';
import { WorkOrderService } from 'src/routes/work-order/services/work-order.service';
import { AuthUser } from 'src/types/user.type';
import {
  ApproveQuotationDto,
  CreateQuotationDto,
  CreateQuotationItemDto,
  CreateQuotationRevisionDto,
  getQuotationWithPaginationDto,
  RejectQuotationDto,
  SetVatExemptionDto,
  UpdateQuotationDto,
} from '../dtos/quotation.dto';
import { EXEMPT_VAT_PERMISSION } from '../constants/quotation-permissions.constant';
import { ProductsService } from 'src/routes/products/services/products.service';
import { IQuotationRecord } from '../interfaces/quotation-record.interface';
import { InjectConnection } from '@nestjs/mongoose';
import { SortCriterial } from 'src/common/pipes/parse-sort.pipe';
import { getPagination } from 'src/common/utils/pagination.util';
import { EQuotationItemType, EQuotationStatus } from '../enums/quotation.enum';
import { QuotationMapper } from '../mapper/quotation.mapper';
import { IQuotationItem } from '../interfaces/quotation.interface';
import { mapMongoId } from 'src/common/helper/mongo.helper';
import { EWorkOrderStatus } from 'src/routes/work-order/enums/work-order.enum';
import {
  multiplyMoney,
  roundMoney,
  sumMoney,
} from 'src/common/utils/money.util';

const CURRENT_VAT_RATE_PERCENT = 7;

@Injectable()
export class QuotationService {
  private readonly logger = new Logger(QuotationService.name);

  constructor(
    @InjectConnection('autoservice')
    private readonly connection: Connection,
    @Inject(QuotationRepository)
    private readonly quotationRepository: QuotationRepository,
    @Inject(WorkOrderService)
    private readonly workOrderService: WorkOrderService,
    @Inject(DocumentNoService)
    private readonly documentNoService: DocumentNoService,
    @Inject(ProductsService)
    private readonly productsService: ProductsService,
    @Inject(WorkOrderTaskRepository)
    private readonly taskRepository: WorkOrderTaskRepository,
  ) {}

  async createQuotation(payload: CreateQuotationDto, user: AuthUser) {
    const session = await this.connection.startSession();

    try {
      session.startTransaction();
      // ดึง Work Order และ สร้างเลขเอกสารแบบ Parallel
      const [workOrder, quotationNo] = await Promise.all([
        this.workOrderService.getWorkOrderById(payload.workOrderId),
        this.documentNoService.generate(EDocumentType.QUOTATION),
      ]);
      if (
        workOrder.status === EWorkOrderStatus.HOLD ||
        (await this.taskRepository.hasPendingAdditionalProblems(
          workOrder.workOrderNo,
          session,
        ))
      ) {
        throw new BusinessException(
          '4001',
          'Create an additional repair quotation as a revision linked to its pending problem',
        );
      }
      // เตรียมรายการ
      const quotationData = await this.prepareQuotation(payload, user);
      // สร้างใบเสนอราคา
      const quotation = await this.quotationRepository.createQuotation(
        {
          quotationNo,
          workOrderId: payload.workOrderId,
          validUntil: payload.validUntil,
          includeVat: quotationData.includeVat,
          taxPercent: quotationData.taxPercent,
          taxExemptReason: quotationData.taxExemptReason,
          partTotal: quotationData.partTotal,
          laborTotal: quotationData.laborTotal,
          serviceTotal: quotationData.serviceTotal,
          discountAmount: quotationData.quotationDiscount,
          vatAmount: quotationData.vatAmount,
          grandTotal: quotationData.grandTotal,
          customerRemark: payload.customerRemark,
          internalRemark: payload.internalRemark,
          items: quotationData.items,
          status: EQuotationStatus.DRAFT,
        },
        user,
        session,
      );

      if (!quotation) {
        throw new BusinessException('5001', 'Failed to create quotation');
      }

      // ผูก Work Order
      await this.workOrderService.updateCurrentQuotation(
        payload.workOrderId,
        quotation._id.toString(),
        user,
        session,
      );

      // อนาคต
      // await reserveStock(...)
      // await createNotification(...)
      // await auditLog(...)

      await session.commitTransaction();

      return quotation;
    } catch (error) {
      await session.abortTransaction();

      this.logger.error(
        `Error creating quotation: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );

      throw error;
    } finally {
      await session.endSession();
    }
  }

  /**
   * @param approvedExemption true when the quotation being edited or revised
   *   was already VAT-exempt, so keeping that exemption needs no new approval.
   */
  private async prepareQuotation(
    payload: CreateQuotationDto | UpdateQuotationDto,
    user: AuthUser,
    approvedExemption = false,
  ) {
    const items = await this.buildQuotationItems(payload.items);

    const partAmounts: number[] = [];
    const laborAmounts: number[] = [];
    const serviceAmounts: number[] = [];

    for (const item of items) {
      switch (item.itemType) {
        case EQuotationItemType.PART:
          partAmounts.push(item.totalAmount);
          break;

        case EQuotationItemType.LABOR:
          laborAmounts.push(item.totalAmount);
          break;

        case EQuotationItemType.SERVICE:
          serviceAmounts.push(item.totalAmount);
          break;
      }
    }

    const partTotal = sumMoney(partAmounts);
    const laborTotal = sumMoney(laborAmounts);
    const serviceTotal = sumMoney(serviceAmounts);
    const subtotal = sumMoney([partTotal, laborTotal, serviceTotal]);
    const includeVat = payload.includeVat ?? true;
    const taxPercent = CURRENT_VAT_RATE_PERCENT;
    if (payload.taxPercent !== undefined && payload.taxPercent !== taxPercent) {
      throw new BusinessException(
        '4001',
        `VAT rate must be ${CURRENT_VAT_RATE_PERCENT}%`,
      );
    }
    const taxExemptReason = payload.taxExemptReason?.trim();
    if (!includeVat && !approvedExemption) {
      this.assertCanExemptVat(user);
    }
    if (!includeVat && !taxExemptReason) {
      throw new BusinessException(
        '4001',
        'A reason is required when a quotation is VAT-exempt',
      );
    }
    const quotationDiscount = roundMoney(payload.discountAmount ?? 0);
    const beforeVat = roundMoney(subtotal - quotationDiscount);
    const vatAmount = includeVat
      ? roundMoney((beforeVat * taxPercent) / 100)
      : 0;
    const grandTotal = sumMoney([beforeVat, vatAmount]);
    if (quotationDiscount > subtotal) {
      throw new BusinessException(
        '4001',
        'Quotation discount cannot exceed subtotal',
      );
    }

    return {
      items,
      partTotal,
      laborTotal,
      serviceTotal,
      includeVat,
      taxPercent,
      taxExemptReason: includeVat ? undefined : taxExemptReason,
      quotationDiscount,
      vatAmount,
      grandTotal,
    };
  }

  private async buildQuotationItems(
    payloadItems: Array<CreateQuotationItemDto>,
  ): Promise<IQuotationItem[]> {
    const items: IQuotationItem[] = [];

    for (const item of payloadItems) {
      items.push(await this.buildQuotationItem(item));
    }

    return items;
  }

  private async buildQuotationItem(
    item: CreateQuotationItemDto,
  ): Promise<IQuotationItem> {
    // กรณีที่เป็น PART ให้ไป ดึง/Validate ข้อมูลจาก ProductsService
    const productData =
      item.itemType === EQuotationItemType.PART
        ? await this.fetchProductDetails(item.sku)
        : null;

    const unitPrice = productData?.unitPrice ?? item.unitPrice ?? 0;
    const description = productData?.description ?? item.description ?? '';
    const lineDiscount = roundMoney(item.discountAmount ?? 0);
    const grossTotal = multiplyMoney(unitPrice, item.quantity);

    // Validate ส่วนลดรายรายการ
    if (lineDiscount > grossTotal) {
      throw new BusinessException(
        '4001',
        'Item discount cannot exceed item total',
      );
    }

    return {
      itemType: item.itemType,
      productId: productData?.productId,
      sku: productData?.sku,
      description,
      quantity: item.quantity,
      unitPrice,
      discountAmount: lineDiscount,
      totalAmount: roundMoney(grossTotal - lineDiscount),
      remark: item.remark,
    };
  }

  private async fetchProductDetails(sku?: string) {
    if (!sku) {
      throw new BusinessException('4001', 'Product is required');
    }

    const product = await this.productsService.getProductDetail(sku);
    if (!product) {
      throw new BusinessException('4040', 'Product not found');
    }

    const p = product.product;
    return {
      productId: p.id.toString(),
      sku: p.sku,
      description: p.name,
      unitPrice: Number(p.price?.retail ?? 0),
    };
  }

  async deleteQuotation(quotationNo: string, user: AuthUser) {
    try {
      const quotation = await this.quotationRepository.softDelete(
        quotationNo,
        user,
      );
      if (!quotation) {
        throw new BusinessException('5004', 'Failed to delete quotation');
      }
      return {
        success: true,
      };
    } catch (error) {
      throw error;
    }
  }

  async getQuotationByNo(
    quotationNo: string,
    session?: ClientSession,
  ): Promise<IQuotationRecord> {
    try {
      let quotation = await this.quotationRepository.getByQuotationNo(
        quotationNo,
        session,
      );
      if (!quotation && Types.ObjectId.isValid(quotationNo)) {
        quotation = await this.quotationRepository.getQuotationById(
          quotationNo,
          session,
        );
      }

      if (!quotation) {
        throw new BusinessException('4040', 'Quotation not found');
      }
      return QuotationMapper.toRecord(quotation);
    } catch (error) {
      throw error;
    }
  }

  async getQuotationById(
    id: string,
    session?: ClientSession,
  ): Promise<IQuotationRecord> {
    try {
      const quotation = await this.quotationRepository.getQuotationById(
        id,
        session,
      );

      if (!quotation) {
        throw new BusinessException('4040', 'Quotation not found');
      }

      return QuotationMapper.toRecord(quotation);
    } catch (error) {
      throw error;
    }
  }

  /** Quotation records keyed by id; ids that are not found are left out. */
  async getQuotationsByIds(
    ids: readonly string[],
  ): Promise<Map<string, IQuotationRecord>> {
    const quotations = await this.quotationRepository.getQuotationsByIds(ids);
    return new Map(
      quotations.map((quotation) => [
        quotation._id.toString(),
        QuotationMapper.toRecord(quotation),
      ]),
    );
  }

  async updateQuotationStatus(id: string, status: string, user: AuthUser) {
    try {
      // if (status) { เช็คว่าห้าม update status นี้ถ้าเป็น

      // }
      const quotation = await this.quotationRepository.updateStatus(
        id,
        status,
        user,
      );

      if (!quotation) {
        throw new BusinessException(
          '5003',
          'Failed to update quotation status',
        );
      }

      return quotation;
    } catch (error) {
      throw error;
    }
  }

  async getQuotationWithPagination(
    query: getQuotationWithPaginationDto,
    sortBy: SortCriterial,
  ) {
    try {
      const { page, limit, skip } = getPagination(query);
      const result = await this.quotationRepository.findAllWithPaginated(
        { page, limit, skip },
        query,
        sortBy,
      );
      return result;
    } catch (error) {
      throw error;
    }
  }

  async submitForApproval(quotationNo: string, user: AuthUser) {
    const session = await this.connection.startSession();

    try {
      session.startTransaction();
      const quotation = await this.getQuotationByNo(quotationNo, session);

      if (!quotation.isLatest) {
        throw new BusinessException(
          '4001',
          'Only the latest quotation can be sent for approval',
        );
      }

      if (quotation.status !== EQuotationStatus.DRAFT) {
        throw new BusinessException(
          '4001',
          'Only draft quotations can be sent for approval',
        );
      }

      const workOrderNo = quotation.workOrder.workOrderNo;
      const workOrder = await this.workOrderService.getWorkOrderByNo(
        workOrderNo,
        session,
      );
      if (
        workOrder.status !== EWorkOrderStatus.WAITING_QUOTATION &&
        workOrder.status !== EWorkOrderStatus.WAITING_APPROVAL &&
        workOrder.status !== EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL
      ) {
        throw new BusinessException(
          '4004',
          `Work order must be ${EWorkOrderStatus.WAITING_QUOTATION} before sending a quotation`,
        );
      }

      const result = await this.quotationRepository.updateStatus(
        quotation.id,
        EQuotationStatus.PENDING_APPROVAL,
        user,
        session,
      );
      if (!result) {
        throw new BusinessException(
          '5003',
          'Failed to send quotation for approval',
        );
      }

      if (workOrder.status === EWorkOrderStatus.WAITING_QUOTATION) {
        await this.workOrderService.updateStatus(
          workOrderNo,
          EWorkOrderStatus.WAITING_APPROVAL,
          user,
          session,
        );
      }

      await session.commitTransaction();
      return mapMongoId(result.toObject());
    } catch (error) {
      await session.abortTransaction();
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async approveQuotation(
    quotationNo: string,
    payload: ApproveQuotationDto,
    user: AuthUser,
  ) {
    const session = await this.connection.startSession();

    try {
      session.startTransaction();
      const quotation = await this.getQuotationByNo(quotationNo, session);

      if (
        quotation.status !== EQuotationStatus.PENDING_APPROVAL ||
        !quotation.isLatest
      ) {
        throw new BusinessException(
          '4001',
          'Only the latest pending quotation can be approved',
        );
      }
      this.assertNotExpired(quotation);

      const workOrderNo = quotation.workOrder.workOrderNo;
      const workOrder = await this.workOrderService.getWorkOrderByNo(
        workOrderNo,
        session,
      );
      const approvableStatuses = new Set([
        EWorkOrderStatus.WAITING_QUOTATION,
        EWorkOrderStatus.WAITING_APPROVAL,
        EWorkOrderStatus.WAITING_ASSIGNMENT,
        EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL,
        EWorkOrderStatus.HOLD,
        EWorkOrderStatus.IN_PROGRESS,
        EWorkOrderStatus.REWORK,
      ]);
      if (!approvableStatuses.has(workOrder.status)) {
        throw new BusinessException(
          '4004',
          'Work order must be awaiting quotation approval before the quotation can be approved',
        );
      }

      const isActiveRepair =
        workOrder.status === EWorkOrderStatus.IN_PROGRESS ||
        workOrder.status === EWorkOrderStatus.REWORK;
      if (workOrder.status === EWorkOrderStatus.HOLD || isActiveRepair) {
        const additionalProblemId = quotation.additionalProblemId?.toString();
        if (!additionalProblemId) {
          throw new BusinessException(
            '4004',
            'An additional repair quotation must be linked to a pending problem',
          );
        }
        const pendingProblem =
          await this.taskRepository.findPendingAdditionalProblem(
            workOrder.workOrderNo,
            additionalProblemId,
            session,
          );
        if (!pendingProblem) {
          throw new BusinessException(
            '4004',
            'The linked additional problem is no longer pending',
          );
        }
      }

      const result = await this.quotationRepository.approveQuotation(
        quotation.id,
        payload,
        user,
        session,
      );
      if (!result) {
        throw this.quotationConflict(
          'The quotation was changed by another request; reload and try again',
        );
      }

      if (
        workOrder.status === EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL ||
        workOrder.status === EWorkOrderStatus.HOLD ||
        isActiveRepair
      ) {
        await session.commitTransaction();
        return mapMongoId(result);
      }

      // Legacy pending quotations may still have a work order in
      // WAITING_QUOTATION. Complete the missing intermediate transition before
      // moving on to assignment, keeping all state changes in this transaction.
      if (workOrder.status === EWorkOrderStatus.WAITING_QUOTATION) {
        await this.workOrderService.updateStatus(
          workOrderNo,
          EWorkOrderStatus.WAITING_APPROVAL,
          user,
          session,
        );
      }
      if (workOrder.status !== EWorkOrderStatus.WAITING_ASSIGNMENT) {
        await this.workOrderService.updateStatus(
          workOrderNo,
          EWorkOrderStatus.WAITING_ASSIGNMENT,
          user,
          session,
        );
      }

      await session.commitTransaction();
      return mapMongoId(result);
    } catch (error) {
      await session.abortTransaction();
      throw error;
    } finally {
      await session.endSession();
    }
  }

  // กรณีที่ต้องการสร้าง Revision ของ Quotation เดิม โดยจะทำการ Mark Quotation เดิมเป็น Old Version และสร้าง Quotation ใหม่ที่เป็น Latest Version
  // ใช้เมื่อถูกปฏิเสธ หรือเมื่อลูกค้าอนุมัติเพียงบางรายการและต้องสร้างฉบับใหม่จากรายการที่เลือก
  async createRevision(
    quotationNo: string,
    payload: CreateQuotationRevisionDto,
    user: AuthUser,
  ) {
    const session = await this.connection.startSession();

    try {
      session.startTransaction();
      const oldQuotation = await this.getQuotationByNo(quotationNo, session);

      if (!oldQuotation.isLatest) {
        throw new BusinessException(
          '4001',
          'Only latest quotation can create revision',
        );
      }

      if (
        oldQuotation.status === EQuotationStatus.CANCELLED ||
        oldQuotation.status === EQuotationStatus.EXPIRED
      ) {
        throw new BusinessException(
          '4001',
          'Cancelled or expired quotation cannot create revision',
        );
      }

      let revisionItems: CreateQuotationItemDto[] = oldQuotation.items.map(
        (item) => ({
          itemType: item.itemType,
          productId: item.productId,
          sku: item.sku,
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          discountAmount: item.discountAmount,
          remark: item.remark,
        }),
      );

      if (payload.items !== undefined) {
        if (!payload.items.length) {
          throw new BusinessException(
            '4001',
            'A quotation revision must contain at least one item',
          );
        }
        revisionItems = payload.items;
      }

      if (payload.additionalItems !== undefined) {
        revisionItems = [...revisionItems, ...payload.additionalItems];
      }

      let includeVat = oldQuotation.includeVat;
      if (payload.includeVat !== undefined) {
        includeVat = payload.includeVat;
      }

      let taxPercent = oldQuotation.taxPercent;
      if (payload.taxPercent !== undefined) {
        taxPercent = payload.taxPercent;
      }

      let discountAmount = oldQuotation.discountAmount;
      if (payload.discountAmount !== undefined) {
        discountAmount = payload.discountAmount;
      }

      const revisionPayload: CreateQuotationDto = {
        workOrderId: oldQuotation.workOrder.id,
        validUntil: oldQuotation.validUntil,
        includeVat,
        taxPercent,
        taxExemptReason:
          payload.taxExemptReason ?? oldQuotation.taxExemptReason,
        discountAmount,
        customerRemark: oldQuotation.customerRemark,
        internalRemark: oldQuotation.internalRemark,
        items: revisionItems,
      };

      if (payload.validUntil !== undefined) {
        revisionPayload.validUntil = payload.validUntil;
      }

      if (payload.customerRemark !== undefined) {
        revisionPayload.customerRemark = payload.customerRemark;
      }

      if (payload.internalRemark !== undefined) {
        revisionPayload.internalRemark = payload.internalRemark;
      }
      const workOrder = await this.workOrderService.getWorkOrderByNo(
        oldQuotation.workOrder.workOrderNo,
        session,
      );
      const isAdditionalRepairRevision =
        oldQuotation.status === EQuotationStatus.APPROVED &&
        (workOrder.status === EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL ||
          workOrder.status === EWorkOrderStatus.HOLD ||
          workOrder.status === EWorkOrderStatus.IN_PROGRESS ||
          workOrder.status === EWorkOrderStatus.REWORK) &&
        (payload.additionalItems?.length ?? 0) > 0 &&
        payload.items === undefined;
      if (isAdditionalRepairRevision && !payload.additionalProblemId) {
        throw new BusinessException(
          '4001',
          'Additional repair quotation requires the reported problem ID',
        );
      }
      if (
        oldQuotation.status !== EQuotationStatus.REJECTED &&
        !isAdditionalRepairRevision &&
        !(
          oldQuotation.status === EQuotationStatus.PENDING_APPROVAL &&
          payload.items !== undefined
        )
      ) {
        throw new BusinessException(
          '4001',
          'Only rejected quotations or approved quotations awaiting additional repair approval can create a revision',
        );
      }
      const isPartialApprovalRevision =
        oldQuotation.status === EQuotationStatus.PENDING_APPROVAL &&
        payload.items !== undefined;
      if (
        isPartialApprovalRevision &&
        (!payload.customerName?.trim() || !payload.method)
      ) {
        throw new BusinessException(
          '4001',
          'Partial approval requires customer name and approval method',
        );
      }
      if (isPartialApprovalRevision) {
        if (payload.items!.length >= oldQuotation.items.length) {
          throw new BusinessException(
            '4001',
            'Partial approval revision must contain fewer items than the original quotation',
          );
        }
        const hasInvalidItem = payload.items!.some((item) => {
          const original = oldQuotation.items.find(
            (candidate) =>
              candidate.itemType === item.itemType &&
              (item.itemType === EQuotationItemType.PART
                ? String(candidate.productId) === String(item.productId)
                : candidate.description === item.description),
          );
          return (
            !original ||
            item.quantity > original.quantity ||
            (item.itemType !== EQuotationItemType.PART &&
              item.unitPrice !== original.unitPrice) ||
            (item.discountAmount ?? 0) !== (original.discountAmount ?? 0)
          );
        });
        if (hasInvalidItem) {
          throw new BusinessException(
            '4001',
            'Partial approval revision may only keep original quotation items',
          );
        }
      }
      if (isPartialApprovalRevision) {
        await this.quotationRepository.recordPartialDecision(
          oldQuotation.id,
          payload.customerName!.trim(),
          payload.method!,
          payload.note?.trim(),
          user,
          session,
        );
      }
      if (
        isAdditionalRepairRevision &&
        workOrder.currentQuotationId &&
        String(workOrder.currentQuotationId) !== oldQuotation.id
      ) {
        throw new BusinessException(
          '4001',
          'Only the current quotation can add repair items',
        );
      }
      const additionalProblemId = isAdditionalRepairRevision
        ? payload.additionalProblemId
        : (payload.additionalProblemId ??
          oldQuotation.additionalProblemId?.toString());
      const hasPendingAdditionalProblems =
        await this.taskRepository.hasPendingAdditionalProblems(
          workOrder.workOrderNo,
          session,
        );
      if (
        (workOrder.status === EWorkOrderStatus.HOLD ||
          hasPendingAdditionalProblems) &&
        !additionalProblemId
      ) {
        throw new BusinessException(
          '4001',
          'A quotation created while an additional problem is pending must be linked to that problem',
        );
      }
      if (
        !isAdditionalRepairRevision &&
        oldQuotation.additionalProblemId &&
        payload.additionalProblemId &&
        payload.additionalProblemId !==
          oldQuotation.additionalProblemId.toString()
      ) {
        throw new BusinessException(
          '4001',
          'Quotation revision must remain linked to the same additional problem',
        );
      }
      if (additionalProblemId) {
        if (!Types.ObjectId.isValid(additionalProblemId)) {
          throw new BusinessException(
            '4001',
            'Additional problem ID is invalid',
          );
        }
        const task = await this.taskRepository.findPendingAdditionalProblem(
          workOrder.workOrderNo,
          additionalProblemId,
          session,
        );
        const problem = task?.additionalProblems?.find(
          (item) => item._id.toString() === additionalProblemId,
        );
        if (!problem) {
          throw new BusinessException(
            '4001',
            'Additional problem is not pending on this work order',
          );
        }
        // Older pending problems have no base quotation ID; they are still
        // bound to this work order and require customer approval of the revision.
        if (
          isAdditionalRepairRevision &&
          problem.reportedAgainstQuotationId &&
          problem.reportedAgainstQuotationId.toString() !== oldQuotation.id
        ) {
          throw new BusinessException(
            '4001',
            'Additional problem was reported against a different quotation',
          );
        }
      }
      const quotationData = await this.prepareQuotation(
        revisionPayload,
        user,
        oldQuotation.includeVat === false,
      );

      const newQuotationNo = await this.documentNoService.generate(
        EDocumentType.QUOTATION,
      );
      await this.quotationRepository.markOldVersion(
        oldQuotation.id,
        user,
        session,
      );
      const quotation = await this.quotationRepository.createQuotation(
        {
          quotationNo: newQuotationNo,
          workOrderId: oldQuotation.workOrder.id,
          version: oldQuotation.version + 1,
          isLatest: true,
          additionalProblemId,
          partTotal: quotationData.partTotal,
          laborTotal: quotationData.laborTotal,
          serviceTotal: quotationData.serviceTotal,
          grandTotal: quotationData.grandTotal,
          includeVat: quotationData.includeVat,
          taxPercent: quotationData.taxPercent,
          taxExemptReason: quotationData.taxExemptReason,
          discountAmount: quotationData.quotationDiscount,
          vatAmount: quotationData.vatAmount,
          validUntil: revisionPayload.validUntil,
          customerRemark: revisionPayload.customerRemark,
          internalRemark: revisionPayload.internalRemark,
          items: quotationData.items,
          status: EQuotationStatus.PENDING_APPROVAL,
        },
        user,
        session,
      );

      if (!quotation) {
        throw new BusinessException(
          '5001',
          'Failed to create quotation revision',
        );
      }

      await this.workOrderService.updateCurrentQuotation(
        oldQuotation.workOrder.id,
        quotation._id.toString(),
        user,
        session,
      );
      await session.commitTransaction();
      return mapMongoId(quotation.toObject());
    } catch (error) {
      await session.abortTransaction();
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async expireQuotation() {
    return await this.quotationRepository.expireQuotation();
  }

  async rejectQuotation(
    quotationNo: string,
    decision: RejectQuotationDto,
    user: AuthUser,
  ) {
    const session = await this.connection.startSession();

    try {
      session.startTransaction();
      const quotation = await this.getQuotationByNo(quotationNo, session);

      if (
        quotation.status !== EQuotationStatus.PENDING_APPROVAL ||
        !quotation.isLatest
      ) {
        throw new BusinessException(
          '4001',
          'Only the latest pending quotation can be rejected',
        );
      }

      const result = await this.quotationRepository.rejectQuotation(
        quotation.id,
        decision,
        user,
        session,
      );

      if (!result) {
        throw this.quotationConflict(
          'The quotation was changed by another request; reload and try again',
        );
      }

      await session.commitTransaction();

      return result;
    } catch (error) {
      await session.abortTransaction();
      throw error;
    } finally {
      await session.endSession();
    }
  }

  /**
   * Edits a draft quotation. A quotation already sent to the customer is
   * changed through createRevision instead, so the customer never approves a
   * document that differs from the one they were shown.
   */
  async updateQuotation(
    quotationNo: string,
    payload: UpdateQuotationDto,
    user: AuthUser,
  ) {
    const session = await this.connection.startSession();
    try {
      session.startTransaction();
      const quotation = await this.getQuotationByNo(quotationNo, session);
      this.assertEditableDraft(quotation, payload);

      const workOrder = await this.workOrderService.getWorkOrderByNo(
        quotation.workOrder.workOrderNo,
        session,
      );
      await this.assertAdditionalProblemLink(quotation, workOrder, session);

      const quotationData = await this.prepareQuotation(
        this.withCurrentVatSetting(payload, quotation),
        user,
        quotation.includeVat === false,
      );
      const result = await this.quotationRepository.updateDraftQuotation(
        quotation.id,
        {
          validUntil: payload.validUntil,
          includeVat: quotationData.includeVat,
          taxPercent: quotationData.taxPercent,
          taxExemptReason: quotationData.taxExemptReason,
          partTotal: quotationData.partTotal,
          laborTotal: quotationData.laborTotal,
          serviceTotal: quotationData.serviceTotal,
          discountAmount: quotationData.quotationDiscount,
          vatAmount: quotationData.vatAmount,
          grandTotal: quotationData.grandTotal,
          customerRemark: payload.customerRemark,
          internalRemark: payload.internalRemark,
          items: quotationData.items,
        },
        user,
        session,
      );

      if (!result) {
        throw this.quotationConflict(
          'The quotation is no longer a draft; reload and try again',
        );
      }
      const updated = await this.getQuotationByNo(quotationNo, session);
      await session.commitTransaction();
      return updated;
    } catch (error) {
      if (session.inTransaction()) {
        await session.abortTransaction();
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  private assertEditableDraft(
    quotation: IQuotationRecord,
    payload: UpdateQuotationDto,
  ): void {
    if (quotation.status !== EQuotationStatus.DRAFT) {
      throw this.quotationConflict(
        'Only a draft quotation can be edited; create a revision instead',
      );
    }
    if (payload.workOrderId && payload.workOrderId !== quotation.workOrder.id) {
      throw new BusinessException(
        '4001',
        'The work order of a quotation cannot be changed',
      );
    }
  }

  private async assertAdditionalProblemLink(
    quotation: IQuotationRecord,
    workOrder: { workOrderNo: string; status: EWorkOrderStatus },
    session: ClientSession,
  ): Promise<void> {
    const hasPendingAdditionalProblems =
      await this.taskRepository.hasPendingAdditionalProblems(
        workOrder.workOrderNo,
        session,
      );
    const needsProblemLink =
      workOrder.status === EWorkOrderStatus.HOLD ||
      hasPendingAdditionalProblems;
    if (!needsProblemLink) return;

    const additionalProblemId = quotation.additionalProblemId;
    const pendingProblem = additionalProblemId
      ? await this.taskRepository.findPendingAdditionalProblem(
          workOrder.workOrderNo,
          additionalProblemId,
          session,
        )
      : null;
    if (!pendingProblem) {
      throw new BusinessException(
        '4001',
        'A quotation can only be updated while linked to a pending additional problem',
      );
    }
  }

  /** A customer may not approve a price whose validity date has passed. */
  private assertNotExpired(quotation: IQuotationRecord): void {
    if (!quotation.validUntil) return;
    if (new Date(quotation.validUntil).getTime() >= Date.now()) return;
    throw this.quotationConflict(
      'The quotation has expired; create a revision with a new validity date',
    );
  }

  /**
   * Owner decision D12: marks a draft quotation VAT-exempt, or removes the
   * exemption, without general quotation edit rights. Only the VAT and the
   * totals that depend on it change.
   */
  async setVatExemption(
    quotationNo: string,
    payload: SetVatExemptionDto,
    user: AuthUser,
  ): Promise<IQuotationRecord> {
    this.assertCanExemptVat(user);
    const session = await this.connection.startSession();
    try {
      return await session.withTransaction(async () => {
        const quotation = await this.getQuotationByNo(quotationNo, session);
        if (quotation.status !== EQuotationStatus.DRAFT) {
          throw this.quotationConflict(
            'VAT exemption can only be changed on a draft quotation',
          );
        }
        const reason = payload.reason?.trim();
        if (payload.exempt && !reason) {
          throw new BusinessException(
            '4001',
            'A reason is required when a quotation is VAT-exempt',
          );
        }

        const updated = await this.quotationRepository.updateDraftQuotation(
          quotation.id,
          this.calculateVatTotals(quotation, !payload.exempt, reason),
          user,
          session,
        );
        if (!updated) {
          throw this.quotationConflict(
            'The quotation is no longer a draft; reload and try again',
          );
        }
        return this.getQuotationByNo(quotationNo, session);
      });
    } finally {
      await session.endSession();
    }
  }

  private calculateVatTotals(
    quotation: IQuotationRecord,
    includeVat: boolean,
    reason?: string,
  ) {
    const subtotal = sumMoney([
      quotation.partTotal,
      quotation.laborTotal,
      quotation.serviceTotal,
    ]);
    const beforeVat = roundMoney(subtotal - quotation.discountAmount);
    const vatAmount = includeVat
      ? roundMoney((beforeVat * quotation.taxPercent) / 100)
      : 0;
    return {
      includeVat,
      taxExemptReason: includeVat ? undefined : reason,
      vatAmount,
      grandTotal: sumMoney([beforeVat, vatAmount]),
    };
  }

  /** Keeps the draft's VAT setting when an edit does not mention it. */
  private withCurrentVatSetting(
    payload: UpdateQuotationDto,
    quotation: IQuotationRecord,
  ): UpdateQuotationDto {
    if (payload.includeVat !== undefined) return payload;
    return {
      ...payload,
      includeVat: quotation.includeVat,
      taxExemptReason: payload.taxExemptReason ?? quotation.taxExemptReason,
    };
  }

  private assertCanExemptVat(user: AuthUser): void {
    if (user.permissions?.includes(EXEMPT_VAT_PERMISSION)) return;
    throw new BusinessException(
      '4030',
      'You do not have permission to mark a quotation as VAT-exempt',
      HttpStatus.FORBIDDEN,
    );
  }

  private quotationConflict(message: string): BusinessException {
    return new BusinessException('4090', message, HttpStatus.CONFLICT);
  }
}
