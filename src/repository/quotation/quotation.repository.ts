import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { QuotationEntity, QuotationDocument } from './quotation.schema';
import { ClientSession, FilterQuery, Model, Types } from 'mongoose';
import { AuthUser } from 'src/types/user.type';
import { Type } from 'class-transformer';
import {
  ApproveQuotationDto,
  CreateQuotationDto,
  getQuotationWithPaginationDto,
  RejectQuotationDto,
  UpdateQuotationDto,
} from 'src/routes/quotation/dtos/quotation.dto';
import { SortCriterial } from 'src/common/pipes/parse-sort.pipe';
import {
  EApprovalMethod,
  ECustomerDecision,
  EQuotationStatus,
} from 'src/routes/quotation/enums/quotation.enum';
import { ICreateQuotation } from 'src/routes/quotation/interfaces/quotation.interface';

@Injectable()
export class QuotationRepository {
  constructor(
    @InjectModel(QuotationEntity.name, 'autoservice')
    private readonly quotationEntity: Model<QuotationDocument>,
  ) {}

  async createQuotation(
    payload: ICreateQuotation,
    user: AuthUser,
    session?: ClientSession,
  ) {
    const [quotation] = await this.quotationEntity.create(
      [
        {
          ...payload,
          status: payload.status,
          workOrderId: new Types.ObjectId(payload.workOrderId),
          items: payload.items.map((item) => ({
            ...item,
            productId: item.productId
              ? new Types.ObjectId(item.productId)
              : undefined,
          })),
          createdBy: user.publicId,
        },
      ],
      { session },
    );

    return quotation;
  }

  async getQuotationById(id: string, session?: ClientSession) {
    return this.quotationEntity
      .findOne({
        _id: new Types.ObjectId(id),
        isDeleted: false,
      })
      .populate({
        path: 'workOrderId',
        select: 'workOrderNo vehicleId advisorId status',
      })
      .session(session ?? null)
      .lean();
  }

  /** Several quotations by id, loaded as getQuotationById loads one (F-058). */
  async getQuotationsByIds(ids: readonly string[]) {
    if (!ids.length) {
      return [];
    }
    return this.quotationEntity
      .find({
        _id: { $in: ids.map((id) => new Types.ObjectId(id)) },
        isDeleted: false,
      })
      .populate({
        path: 'workOrderId',
        select: 'workOrderNo vehicleId advisorId status',
      })
      .lean();
  }

  async getByQuotationNo(quotationNo: string, session?: ClientSession) {
    return this.quotationEntity
      .findOne({ quotationNo, isDeleted: false })
      .populate({
        path: 'workOrderId',
        select: 'workOrderNo vehicleId advisorId status',
      })
      .session(session ?? null)
      .lean();
  }

  async softDelete(id: string, user: AuthUser) {
    return this.quotationEntity.findByIdAndUpdate(
      id,
      {
        isDeleted: true,
        updatedBy: user.publicId,
      },
      {
        new: true,
      },
    );
  }

  async updateStatus(
    id: string,
    status: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.quotationEntity.findByIdAndUpdate(
      id,
      {
        status,
        updatedBy: user.publicId,
      },
      {
        new: true,
        session,
      },
    );
  }

  async findAllWithPaginated(
    pagination: { page: number; limit: number; skip: number },
    query: getQuotationWithPaginationDto,
    sortBy: SortCriterial,
  ) {
    const { page, limit, skip } = pagination;

    const filter: FilterQuery<QuotationEntity> = {};

    const [data, total] = await Promise.all([
      this.quotationEntity
        .find(filter)
        .sort(sortBy)
        .skip(skip)
        .limit(limit)
        .populate({
          path: 'workOrderId',
          select: 'workOrderNo',
        })
        .lean(),

      this.quotationEntity.countDocuments(filter),
    ]);

    const formattedData = data.map((quotation) => {
      const workOrder = quotation.workOrderId as {
        _id: unknown;
        workOrderNo?: string;
      };

      return {
        ...quotation,
        workOrderId: workOrder?._id?.toString(),
        workOrderNo: workOrder?.workOrderNo,
      };
    });

    return {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      data: formattedData,
    };
  }

  async rejectQuotation(
    id: string,
    decision: RejectQuotationDto,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.quotationEntity.findOneAndUpdate(
      this.latestPendingFilter(id),
      {
        $set: {
          status: EQuotationStatus.REJECTED,
          customerRemark: decision.reason,
          updatedBy: user.publicId,
        },
        $push: {
          approvalHistory: {
            decision: ECustomerDecision.REJECTED,
            customerName: decision.customerName || 'ไม่ระบุ',
            method: decision.method,
            approvedBy: user.publicId,
            approvedAt: new Date(),
            note: decision.reason,
          },
        },
      },
      {
        new: true,
        session,
      },
    );
  }

  /**
   * Cancels quotations of a work order that were never approved. Approved
   * and closed quotations are kept as they are.
   */
  async cancelOpenByWorkOrderId(
    workOrderId: string,
    user: AuthUser,
    session?: ClientSession,
  ): Promise<number> {
    const result = await this.quotationEntity.updateMany(
      {
        workOrderId: new Types.ObjectId(workOrderId),
        isDeleted: false,
        status: {
          $in: [
            EQuotationStatus.DRAFT,
            EQuotationStatus.WAITING_APPROVAL,
            EQuotationStatus.PENDING_APPROVAL,
          ],
        },
      },
      {
        $set: { status: EQuotationStatus.CANCELLED, updatedBy: user.publicId },
      },
      { session },
    );
    return result.modifiedCount;
  }

  /**
   * Work orders whose latest live quotation (not rejected, expired or
   * cancelled) lists the product (F-043).
   */
  async findWorkOrderIdsQuotingProduct(
    productId: string,
  ): Promise<Types.ObjectId[]> {
    return this.quotationEntity.distinct('workOrderId', {
      'items.productId': new Types.ObjectId(productId),
      isLatest: true,
      isDeleted: false,
      status: {
        $nin: [
          EQuotationStatus.REJECTED,
          EQuotationStatus.EXPIRED,
          EQuotationStatus.CANCELLED,
        ],
      },
    });
  }

  async expireQuotation(session?: ClientSession) {
    return this.quotationEntity.updateMany(
      {
        status: EQuotationStatus.PENDING_APPROVAL,
        validUntil: {
          $lt: new Date(),
        },
        isDeleted: false,
      },
      {
        $set: {
          status: EQuotationStatus.EXPIRED,
        },
      },
      {
        session,
      },
    );
  }

  async markOldVersion(
    quotationId: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.quotationEntity.findByIdAndUpdate(
      new Types.ObjectId(quotationId),
      {
        isLatest: false,
        updatedBy: user.publicId,
      },
      {
        new: true,
        session,
      },
    );
  }

  async recordPartialDecision(
    quotationId: string,
    customerName: string,
    method: EApprovalMethod,
    note: string | undefined,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.quotationEntity.findByIdAndUpdate(
      new Types.ObjectId(quotationId),
      {
        $push: {
          approvalHistory: {
            decision: ECustomerDecision.PARTIAL,
            customerName,
            method,
            approvedBy: user.publicId,
            approvedAt: new Date(),
            note,
          },
        },
        $set: { updatedBy: user.publicId },
      },
      { new: true, session },
    );
  }

  async markLatestVersion(
    quotationId: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.quotationEntity.findByIdAndUpdate(
      new Types.ObjectId(quotationId),
      { isLatest: true, updatedBy: user.publicId },
      { new: true, session },
    );
  }

  async findLatestApprovedByWorkOrder(
    workOrderId: string,
    excludedQuotationId: string,
    session?: ClientSession,
  ) {
    return this.quotationEntity
      .findOne({
        workOrderId: new Types.ObjectId(workOrderId),
        _id: { $ne: new Types.ObjectId(excludedQuotationId) },
        status: EQuotationStatus.APPROVED,
        isDeleted: false,
      })
      .sort({ version: -1 })
      .session(session ?? null)
      .lean();
  }

  async approveQuotation(
    id: string,
    payload: ApproveQuotationDto,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.quotationEntity
      .findOneAndUpdate(
        this.latestPendingFilter(id),
        {
          $set: {
            status: EQuotationStatus.APPROVED,
            updatedBy: user.publicId,
          },
          $push: {
            approvalHistory: {
              decision: ECustomerDecision.APPROVED,
              customerName: payload.customerName,
              method: payload.method,
              approvedBy: user.publicId,
              approvedAt: new Date(),
              note: payload.note,
            },
          },
        },
        {
          new: true,
          session,
        },
      )
      .lean();
  }

  /**
   * Updates a draft quotation. The status condition is part of the filter so
   * a quotation submitted or approved in the meantime is never overwritten:
   * the call then returns null. The work order link cannot be changed here.
   */
  async updateDraftQuotation(
    id: string,
    payload: Omit<Partial<ICreateQuotation>, 'workOrderId'>,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return await this.quotationEntity
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(id),
          status: EQuotationStatus.DRAFT,
          isDeleted: false,
        },
        {
          $set: {
            validUntil: payload.validUntil,
            includeVat: payload.includeVat,
            taxPercent: payload.taxPercent,
            taxExemptReason: payload.taxExemptReason,
            partTotal: payload.partTotal,
            laborTotal: payload.laborTotal,
            serviceTotal: payload.serviceTotal,
            discountAmount: payload.discountAmount,
            vatAmount: payload.vatAmount,
            grandTotal: payload.grandTotal,
            customerRemark: payload.customerRemark,
            internalRemark: payload.internalRemark,
            items: payload.items,
            updatedBy: user.publicId,
          },
        },
        {
          new: true,
          session,
        },
      )
      .lean();
  }

  /** Matches a quotation only while it is still the latest pending version. */
  private latestPendingFilter(id: string) {
    return {
      _id: new Types.ObjectId(id),
      status: EQuotationStatus.PENDING_APPROVAL,
      isLatest: true,
      isDeleted: false,
    };
  }
}
