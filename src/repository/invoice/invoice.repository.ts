import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, FilterQuery, Model, Types } from 'mongoose';
import { AuthUser } from 'src/types/user.type';
import {
  CreatePaymentDto,
  CreateRefundDto,
} from 'src/routes/billing/dtos/billing.dto';
import {
  EInvoiceStatus,
  EPaymentMethod,
} from 'src/routes/billing/enums/billing.enum';
import { SortCriterial } from 'src/common/pipes/parse-sort.pipe';
import {
  InvoiceListQueryDto,
  PaymentListQueryDto,
} from 'src/routes/billing/dtos/billing.dto';
import { InvoiceDocument, InvoiceEntity } from './invoice.schema';
import { getPaymentDateRange } from 'src/routes/billing/utils/billing.utils';
import { searchRegExp } from 'src/common/utils/regex.util';

type PageInput = { page: number; limit: number; skip: number };

@Injectable()
export class InvoiceRepository {
  constructor(
    @InjectModel(InvoiceEntity.name, 'autoservice')
    private readonly model: Model<InvoiceDocument>,
  ) {}

  async create(
    payload: Record<string, unknown>,
    user: AuthUser,
    session?: ClientSession,
  ) {
    const [invoice] = await this.model.create(
      [{ ...payload, createdBy: user.publicId }],
      { session },
    );
    return invoice;
  }

  async findById(id: string, session?: ClientSession) {
    return this.model
      .findOne({ _id: id, isDeleted: false })
      .session(session ?? null)
      .lean();
  }

  async findByWorkOrderId(workOrderId: string, session?: ClientSession) {
    return this.model
      .findOne({
        workOrderId: new Types.ObjectId(workOrderId),
        isDeleted: false,
        status: { $ne: EInvoiceStatus.VOID },
      })
      .session(session ?? null)
      .lean();
  }

  async findByWorkOrderNo(workOrderNo: string, session?: ClientSession) {
    return this.model
      .findOne({
        workOrderNo,
        isDeleted: false,
        status: { $ne: EInvoiceStatus.VOID },
      })
      .session(session ?? null)
      .lean();
  }

  /**
   * Non-void invoices of several work orders, matched by id or by number as
   * findByWorkOrderId and findByWorkOrderNo do one at a time (F-058).
   */
  async findActiveByWorkOrders(
    workOrders: ReadonlyArray<{
      _id: { toString(): string };
      workOrderNo: string;
    }>,
  ) {
    if (!workOrders.length) {
      return [];
    }
    return this.model
      .find({
        $or: [
          {
            workOrderId: {
              $in: workOrders.map(
                (workOrder) => new Types.ObjectId(workOrder._id.toString()),
              ),
            },
          },
          {
            workOrderNo: {
              $in: workOrders.map((workOrder) => workOrder.workOrderNo),
            },
          },
        ],
        isDeleted: false,
        status: { $ne: EInvoiceStatus.VOID },
      })
      .select('workOrderId workOrderNo')
      .lean();
  }

  async findVoidedByWorkOrderId(workOrderId: string, session?: ClientSession) {
    return this.model
      .findOne({
        workOrderId: new Types.ObjectId(workOrderId),
        isDeleted: false,
        status: EInvoiceStatus.VOID,
      })
      .session(session ?? null)
      .lean();
  }

  async findVoidedByWorkOrderNo(workOrderNo: string, session?: ClientSession) {
    return this.model
      .findOne({ workOrderNo, isDeleted: false, status: EInvoiceStatus.VOID })
      .session(session ?? null)
      .lean();
  }

  async reissueVoided(
    id: string,
    payload: Record<string, unknown>,
    previousInvoiceNo: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    const auditEvents = Array.isArray(payload.auditEvents)
      ? payload.auditEvents
      : [];
    const invoiceFields = { ...payload };
    delete invoiceFields.auditEvents;
    return this.model
      .findOneAndUpdate(
        { _id: id, isDeleted: false, status: EInvoiceStatus.VOID },
        {
          $set: { ...invoiceFields, updatedBy: user.publicId },
          $push: {
            auditEvents: {
              $each: [
                {
                  action: 'REISSUED',
                  referenceNo: previousInvoiceNo,
                  note: `Reissued as ${String(invoiceFields.invoiceNo ?? '')}`,
                  performedBy: user.publicId,
                  occurredAt: new Date(),
                },
                ...auditEvents,
              ],
            },
          },
        },
        { new: true, session },
      )
      .lean();
  }

  async addPayment(
    id: string,
    payment: CreatePaymentDto & { paymentNo: string },
    paidAmount: number,
    status: EInvoiceStatus,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          _id: id,
          isDeleted: false,
          status: { $nin: [EInvoiceStatus.PAID, EInvoiceStatus.VOID] },
          ...(payment.idempotencyKey
            ? { 'payments.idempotencyKey': { $ne: payment.idempotencyKey } }
            : {}),
        },
        {
          $push: {
            payments: {
              ...payment,
              receivedBy: user.publicId,
            },
            auditEvents: {
              action: 'PAYMENT_RECEIVED',
              referenceNo: payment.paymentNo,
              note: payment.note,
              performedBy: user.publicId,
            },
          },
          $set: {
            paidAmount,
            status,
            updatedBy: user.publicId,
          },
        },
        { new: true, session },
      )
      .lean();
  }

  async findAllPaginated(
    pagination: PageInput,
    query: InvoiceListQueryDto,
    sortBy?: SortCriterial | null,
  ) {
    const filter = this.buildInvoiceFilter(query);
    const [data, total] = await Promise.all([
      this.model
        .find(filter)
        .sort(sortBy ?? { createdAt: 'desc' })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
      this.model.countDocuments(filter),
    ]);
    return {
      page: pagination.page,
      limit: pagination.limit,
      total,
      totalPages: Math.ceil(total / pagination.limit),
      data,
    };
  }

  async getSummary() {
    const rows = await this.model.aggregate<{
      _id: EInvoiceStatus;
      count: number;
      grandTotal: number;
      paidAmount: number;
      refundedAmount: number;
    }>([
      { $match: { isDeleted: false } },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          grandTotal: { $sum: '$grandTotal' },
          paidAmount: { $sum: '$paidAmount' },
          refundedAmount: { $sum: '$refundedAmount' },
        },
      },
    ]);
    const byStatus = rows.reduce<Record<string, number>>((result, row) => {
      result[row._id] = row.count;
      return result;
    }, {});
    const totalInvoices = rows.reduce((sum, row) => sum + row.count, 0);
    const totalAmount = rows.reduce((sum, row) => sum + row.grandTotal, 0);
    const paidAmount = rows.reduce((sum, row) => sum + row.paidAmount, 0);
    const refundedAmount = rows.reduce(
      (sum, row) => sum + row.refundedAmount,
      0,
    );
    const outstandingAmount = rows
      .filter((row) => row._id !== EInvoiceStatus.VOID)
      .reduce(
        (sum, row) =>
          sum +
          Math.max(0, row.grandTotal - row.paidAmount + row.refundedAmount),
        0,
      );
    return {
      totalInvoices,
      totalAmount,
      paidAmount,
      refundedAmount,
      outstandingAmount,
      byStatus,
    };
  }

  async voidInvoice(
    id: string,
    reason: string,
    user: AuthUser,
    invoiceNo: string,
    session?: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          _id: id,
          isDeleted: false,
          status: {
            $in: [
              EInvoiceStatus.ISSUED,
              EInvoiceStatus.PARTIALLY_PAID,
              EInvoiceStatus.PAID,
            ],
          },
        },
        {
          $push: {
            auditEvents: {
              action: 'VOIDED',
              referenceNo: invoiceNo,
              note: reason,
              performedBy: user.publicId,
            },
          },
          $set: {
            status: EInvoiceStatus.VOID,
            updatedBy: user.publicId,
          },
        },
        { new: true, session },
      )
      .lean();
  }

  async addRefund(
    id: string,
    refund: CreateRefundDto & { refundNo: string },
    refundedAmount: number,
    status: EInvoiceStatus,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          _id: id,
          isDeleted: false,
          ...(refund.idempotencyKey
            ? { 'refunds.idempotencyKey': { $ne: refund.idempotencyKey } }
            : {}),
          status: {
            $in: [
              EInvoiceStatus.PAID,
              EInvoiceStatus.PARTIALLY_PAID,
              EInvoiceStatus.PARTIALLY_REFUNDED,
            ],
          },
        },
        {
          $push: {
            refunds: {
              ...refund,
              refundedBy: user.publicId,
            },
            auditEvents: {
              action: 'REFUNDED',
              referenceNo: refund.refundNo,
              note: refund.reason,
              performedBy: user.publicId,
            },
          },
          $set: {
            refundedAmount,
            status,
            updatedBy: user.publicId,
          },
        },
        { new: true, session },
      )
      .lean();
  }

  async findPaymentByNo(paymentNo: string) {
    return this.model
      .findOne({ isDeleted: false, 'payments.paymentNo': paymentNo })
      .lean();
  }

  findRefundByIdempotencyKey(idempotencyKey: string, session?: ClientSession) {
    return this.model
      .findOne({ isDeleted: false, 'refunds.idempotencyKey': idempotencyKey })
      .session(session ?? null)
      .lean();
  }

  findPaymentByIdempotencyKey(idempotencyKey: string, session?: ClientSession) {
    return this.model
      .findOne({ isDeleted: false, 'payments.idempotencyKey': idempotencyKey })
      .session(session ?? null)
      .lean();
  }

  async findPaymentsPaginated(
    pagination: PageInput,
    query: PaymentListQueryDto,
  ) {
    const pipeline = [
      ...this.buildPaymentPipeline(query),
      { $sort: { 'payments.paidAt': -1 as const } },
      {
        $project: {
          _id: 0,
          invoiceId: '$_id',
          invoiceNo: 1,
          workOrderNo: 1,
          billingParty: 1,
          vehicleSnapshot: 1,
          paymentNo: '$payments.paymentNo',
          amount: '$payments.amount',
          method: '$payments.method',
          reference: '$payments.reference',
          note: '$payments.note',
          paidAt: '$payments.paidAt',
          receivedBy: '$payments.receivedBy',
        },
      },
    ];
    const [data, count] = await Promise.all([
      this.model.aggregate([
        ...pipeline,
        { $skip: pagination.skip },
        { $limit: pagination.limit },
      ]),
      this.model.aggregate([...pipeline, { $count: 'total' }]),
    ]);
    const total = count[0]?.total ?? 0;
    return {
      page: pagination.page,
      limit: pagination.limit,
      total,
      totalPages: Math.ceil(total / pagination.limit),
      data,
    };
  }

  async getPaymentsSummary(query: PaymentListQueryDto) {
    const pipeline = this.buildPaymentPipeline(query);
    const interval = query.chartInterval ?? 'day';
    const intervalLimit = interval === 'day' ? 14 : 12;
    const paymentDate = '$payments.paidAt';
    const periodGroup: Record<string, unknown> =
      interval === 'week'
        ? {
            year: {
              $isoWeekYear: { date: paymentDate, timezone: 'Asia/Bangkok' },
            },
            week: { $isoWeek: { date: paymentDate, timezone: 'Asia/Bangkok' } },
          }
        : {
            $dateToString: {
              format: interval === 'month' ? '%Y-%m' : '%Y-%m-%d',
              date: paymentDate,
              timezone: 'Asia/Bangkok',
            },
          };
    const periodProjection: unknown =
      interval === 'week'
        ? {
            $concat: [
              { $toString: '$_id.year' },
              '-W',
              {
                $cond: [
                  { $lt: ['$_id.week', 10] },
                  { $concat: ['0', { $toString: '$_id.week' }] },
                  { $toString: '$_id.week' },
                ],
              },
            ],
          }
        : '$_id';
    const [totals, byMethod, series] = await Promise.all([
      this.model.aggregate<{
        totalAmount: number;
        totalTransactions: number;
        latestPaymentAt?: Date;
      }>([
        ...pipeline,
        {
          $group: {
            _id: null,
            totalAmount: { $sum: { $ifNull: ['$payments.amount', 0] } },
            totalTransactions: { $sum: 1 },
            latestPaymentAt: { $max: '$payments.paidAt' },
          },
        },
        {
          $project: {
            _id: 0,
            totalAmount: 1,
            totalTransactions: 1,
            latestPaymentAt: 1,
          },
        },
      ]),
      this.model.aggregate<{
        method: EPaymentMethod;
        amount: number;
        transactions: number;
      }>([
        ...pipeline,
        {
          $group: {
            _id: '$payments.method',
            amount: { $sum: { $ifNull: ['$payments.amount', 0] } },
            transactions: { $sum: 1 },
          },
        },
        { $sort: { amount: -1 } },
        { $project: { _id: 0, method: '$_id', amount: 1, transactions: 1 } },
      ]),
      this.model.aggregate<{
        period: string;
        amount: number;
        transactions: number;
      }>([
        ...pipeline,
        {
          $group: {
            _id: periodGroup,
            amount: { $sum: { $ifNull: ['$payments.amount', 0] } },
            transactions: { $sum: 1 },
          },
        },
        { $sort: { _id: -1 } },
        { $limit: intervalLimit },
        { $sort: { _id: 1 } },
        {
          $project: {
            _id: 0,
            period: periodProjection,
            amount: 1,
            transactions: 1,
          },
        },
      ]),
    ]);
    const total = totals[0];
    const latestCashFlowTotal = series.reduce(
      (sum, item) => sum + Number(item.amount ?? 0),
      0,
    );
    const periodCount = series.length;
    return {
      interval,
      totalAmount: Number(total?.totalAmount ?? 0),
      totalTransactions: Number(total?.totalTransactions ?? 0),
      averagePeriodAmount: periodCount
        ? Number((latestCashFlowTotal / periodCount).toFixed(2))
        : 0,
      latestPaymentAt: total?.latestPaymentAt,
      series: series.map((item) => ({
        period: item.period,
        amount: Number(item.amount ?? 0),
        transactions: Number(item.transactions ?? 0),
      })),
      byMethod: byMethod.map((item) => ({
        method: item.method,
        amount: Number(item.amount ?? 0),
        transactions: Number(item.transactions ?? 0),
      })),
    };
  }

  private buildPaymentPipeline(query: PaymentListQueryDto) {
    const match: FilterQuery<InvoiceEntity> = { isDeleted: false };
    const paymentMatch: Record<string, unknown> = {};
    if (query.method) paymentMatch['payments.method'] = query.method;
    if (query.paidFrom || query.paidTo) {
      const dateRange = getPaymentDateRange(query.paidFrom, query.paidTo);
      paymentMatch['payments.paidAt'] = {
        ...(dateRange.from ? { $gte: dateRange.from } : {}),
        ...(dateRange.to ? { $lte: dateRange.to } : {}),
      };
    }
    if (query.keyword?.trim()) {
      const keyword = searchRegExp(query.keyword);
      paymentMatch.$or = [
        { invoiceNo: keyword },
        { workOrderNo: keyword },
        { 'billingParty.name': keyword },
        { 'payments.paymentNo': keyword },
        { 'payments.reference': keyword },
      ];
    }
    return [
      { $match: match },
      { $unwind: '$payments' },
      ...(Object.keys(paymentMatch).length ? [{ $match: paymentMatch }] : []),
    ];
  }

  private buildInvoiceFilter(
    query: InvoiceListQueryDto,
  ): FilterQuery<InvoiceEntity> {
    const filter: FilterQuery<InvoiceEntity> = { isDeleted: false };
    if (query.status) filter.status = query.status;
    if (query.issuedFrom || query.issuedTo) {
      filter.createdAt = {
        ...(query.issuedFrom ? { $gte: new Date(query.issuedFrom) } : {}),
        ...(query.issuedTo
          ? { $lte: new Date(`${query.issuedTo}T23:59:59.999Z`) }
          : {}),
      };
    }
    if (query.keyword?.trim()) {
      const keyword = searchRegExp(query.keyword);
      filter.$or = [
        { invoiceNo: keyword },
        { workOrderNo: keyword },
        { 'billingParty.name': keyword },
        { 'vehicleSnapshot.licensePlate': keyword },
      ];
    }
    return filter;
  }
}
