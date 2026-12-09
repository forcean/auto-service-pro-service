import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { AuthUser } from 'src/types/user.type';
import {
  CreateWorkOrderPaymentDto,
  PaymentListQueryDto,
} from 'src/routes/billing/dtos/billing.dto';
import { EPaymentMethod } from 'src/routes/billing/enums/billing.enum';
import {
  WorkOrderPaymentDocument,
  WorkOrderPaymentEntity,
} from './work-order-payment.schema';
import { getPaymentDateRange } from 'src/routes/billing/billing.utils';

@Injectable()
export class WorkOrderPaymentRepository {
  constructor(
    @InjectModel(WorkOrderPaymentEntity.name, 'autoservice')
    private readonly model: Model<WorkOrderPaymentDocument>,
  ) {}

  async findPaymentsPaginated(
    pagination: { page: number; limit: number; skip: number },
    query: PaymentListQueryDto,
  ) {
    const pipeline = this.buildPaymentReportPipeline(query);
    const [data, count] = await Promise.all([
      this.model.aggregate([
        ...pipeline,
        { $sort: { paidAt: -1, _id: -1 } },
        { $skip: pagination.skip },
        { $limit: pagination.limit },
        this.paymentReportProjection(),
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
    const pipeline = this.buildPaymentReportPipeline(query);
    const interval = query.chartInterval ?? 'day';
    const intervalLimit = interval === 'day' ? 14 : 12;
    const periodGroup: Record<string, unknown> =
      interval === 'week'
        ? {
            year: {
              $isoWeekYear: { date: '$paidAt', timezone: 'Asia/Bangkok' },
            },
            week: { $isoWeek: { date: '$paidAt', timezone: 'Asia/Bangkok' } },
          }
        : {
            $dateToString: {
              format: interval === 'month' ? '%Y-%m' : '%Y-%m-%d',
              date: '$paidAt',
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
      this.model.aggregate([
        ...pipeline,
        {
          $group: {
            _id: null,
            totalAmount: { $sum: '$amount' },
            totalTransactions: { $sum: 1 },
            latestPaymentAt: { $max: '$paidAt' },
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
      this.model.aggregate([
        ...pipeline,
        {
          $group: {
            _id: '$method',
            amount: { $sum: '$amount' },
            transactions: { $sum: 1 },
          },
        },
        { $sort: { amount: -1 } },
        { $project: { _id: 0, method: '$_id', amount: 1, transactions: 1 } },
      ]),
      this.model.aggregate([
        ...pipeline,
        {
          $group: {
            _id: periodGroup,
            amount: { $sum: '$amount' },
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
      (sum: number, item: { amount?: number }) =>
        sum + Number(item.amount ?? 0),
      0,
    );
    return {
      interval,
      totalAmount: Number(total?.totalAmount ?? 0),
      totalTransactions: Number(total?.totalTransactions ?? 0),
      averagePeriodAmount: series.length
        ? Number((latestCashFlowTotal / series.length).toFixed(2))
        : 0,
      latestPaymentAt: total?.latestPaymentAt,
      series: series.map((item: any) => ({
        period: item.period,
        amount: Number(item.amount ?? 0),
        transactions: Number(item.transactions ?? 0),
      })),
      byMethod: byMethod.map((item: any) => ({
        method: item.method,
        amount: Number(item.amount ?? 0),
        transactions: Number(item.transactions ?? 0),
      })),
    };
  }

  private buildPaymentReportPipeline(query: PaymentListQueryDto): any[] {
    const match: Record<string, unknown> = { isDeleted: false };
    if (query.method) match.method = query.method;
    if (query.paidFrom || query.paidTo) {
      const dateRange = getPaymentDateRange(query.paidFrom, query.paidTo);
      match.paidAt = {
        ...(dateRange.from ? { $gte: dateRange.from } : {}),
        ...(dateRange.to ? { $lte: dateRange.to } : {}),
      };
    }

    const pipeline: any[] = [
      { $match: match },
      {
        $lookup: {
          from: 'work_orders',
          localField: 'workOrderNo',
          foreignField: 'workOrderNo',
          as: 'workOrder',
        },
      },
      { $unwind: { path: '$workOrder', preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: 'customersVehicle',
          localField: 'workOrder.vehicleId',
          foreignField: '_id',
          as: 'vehicle',
        },
      },
      { $unwind: { path: '$vehicle', preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: 'invoices',
          let: { workOrderNo: '$workOrderNo' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ['$workOrderNo', '$$workOrderNo'] },
                    { $eq: ['$isDeleted', false] },
                  ],
                },
              },
            },
            { $sort: { createdAt: -1, _id: -1 } },
            { $limit: 1 },
            { $project: { invoiceNo: 1, _id: 1 } },
          ],
          as: 'invoice',
        },
      },
      { $unwind: { path: '$invoice', preserveNullAndEmptyArrays: true } },
    ];

    if (query.keyword?.trim()) {
      const escaped = query.keyword
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const keyword = new RegExp(escaped, 'i');
      pipeline.push({
        $match: {
          $or: [
            { paymentNo: keyword },
            { workOrderNo: keyword },
            { reference: keyword },
            { note: keyword },
            { 'invoice.invoiceNo': keyword },
            { 'vehicle.billingName': keyword },
            { 'vehicle.firstname': keyword },
            { 'vehicle.lastname': keyword },
            { 'vehicle.licensePlate': keyword },
          ],
        },
      });
    }

    return pipeline;
  }

  private paymentReportProjection() {
    return {
      $project: {
        _id: 0,
        invoiceId: '$invoice._id',
        invoiceNo: { $ifNull: ['$invoice.invoiceNo', ''] },
        workOrderNo: 1,
        billingParty: {
          name: {
            $ifNull: [
              '$vehicle.billingName',
              {
                $trim: {
                  input: {
                    $concat: [
                      { $ifNull: ['$vehicle.firstname', ''] },
                      ' ',
                      { $ifNull: ['$vehicle.lastname', ''] },
                    ],
                  },
                },
              },
            ],
          },
          phone: '$vehicle.phoneNumber',
          taxId: '$vehicle.taxId',
          address: '$vehicle.billingAddress',
          branchNo: '$vehicle.branchNo',
        },
        vehicleSnapshot: {
          licensePlate: '$vehicle.licensePlate',
          province: '$vehicle.province',
          brand: '$vehicle.vehicle.brand',
          model: '$vehicle.vehicle.model',
        },
        paymentNo: 1,
        amount: 1,
        method: 1,
        reference: 1,
        note: 1,
        paidAt: 1,
        receivedBy: 1,
        source: { $literal: 'PREPAYMENT' },
        prepaymentType: '$type',
      },
    };
  }

  async create(
    payload: CreateWorkOrderPaymentDto & {
      paymentNo: string;
      workOrderId: string;
      workOrderNo: string;
    },
    user: AuthUser,
    session?: ClientSession,
  ) {
    const [payment] = await this.model.create(
      [
        {
          ...payload,
          workOrderId: new Types.ObjectId(payload.workOrderId),
          receivedBy: user.publicId,
        },
      ],
      { session },
    );
    return payment;
  }

  findByWorkOrderNo(workOrderNo: string, session?: ClientSession) {
    return this.model
      .find({ workOrderNo, isDeleted: false })
      .sort({ paidAt: -1 })
      .session(session ?? null)
      .lean();
  }

  findAvailableByWorkOrderNo(workOrderNo: string, session?: ClientSession) {
    return this.model
      .find({
        workOrderNo,
        isDeleted: false,
        $expr: {
          $gt: [
            '$amount',
            {
              $add: [
                { $ifNull: ['$allocatedAmount', 0] },
                { $ifNull: ['$refundedAmount', 0] },
                { $ifNull: ['$creditedAmount', 0] },
              ],
            },
          ],
        },
      })
      .sort({ paidAt: 1, _id: 1 })
      .session(session ?? null)
      .lean();
  }

  findByPaymentNo(
    paymentNo: string,
    workOrderNo?: string,
    session?: ClientSession,
  ) {
    return this.model
      .findOne({
        paymentNo,
        ...(workOrderNo ? { workOrderNo } : {}),
        isDeleted: false,
      })
      .session(session ?? null)
      .lean();
  }

  findByIdempotencyKey(idempotencyKey: string, session?: ClientSession) {
    return this.model
      .findOne({ idempotencyKey })
      .session(session ?? null)
      .lean();
  }

  async addRefund(
    paymentId: string,
    workOrderNo: string,
    refund: {
      idempotencyKey?: string;
      refundNo: string;
      amount: number;
      reason: string;
      method: EPaymentMethod;
      invoiceNo: string;
    },
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(paymentId),
          workOrderNo,
          isDeleted: false,
          ...(refund.idempotencyKey
            ? { 'refunds.idempotencyKey': { $ne: refund.idempotencyKey } }
            : {}),
          $expr: {
            $gte: [
              {
                $subtract: [
                  '$amount',
                  {
                    $add: [
                      { $ifNull: ['$allocatedAmount', 0] },
                      { $ifNull: ['$refundedAmount', 0] },
                      { $ifNull: ['$creditedAmount', 0] },
                    ],
                  },
                ],
              },
              { $subtract: [refund.amount, 0.005] },
            ],
          },
        },
        {
          $inc: { refundedAmount: refund.amount },
          $push: {
            refunds: { ...refund, refundedBy: user.publicId },
          },
        },
        { new: true, session },
      )
      .lean();
  }

  async addCreditTransfer(
    paymentId: string,
    workOrderNo: string,
    transfer: {
      idempotencyKey?: string;
      creditNo: string;
      amount: number;
      customerId: string;
      invoiceNo: string;
    },
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(paymentId),
          workOrderNo,
          isDeleted: false,
          ...(transfer.idempotencyKey
            ? {
                'creditTransfers.idempotencyKey': {
                  $ne: transfer.idempotencyKey,
                },
              }
            : {}),
          $expr: {
            $gte: [
              {
                $subtract: [
                  '$amount',
                  {
                    $add: [
                      { $ifNull: ['$allocatedAmount', 0] },
                      { $ifNull: ['$refundedAmount', 0] },
                      { $ifNull: ['$creditedAmount', 0] },
                    ],
                  },
                ],
              },
              { $subtract: [transfer.amount, 0.005] },
            ],
          },
        },
        {
          $inc: { creditedAmount: transfer.amount },
          $push: {
            creditTransfers: {
              ...transfer,
              customerId: new Types.ObjectId(transfer.customerId),
              transferredBy: user.publicId,
            },
          },
        },
        { new: true, session },
      )
      .lean();
  }

  findByRefundIdempotencyKey(idempotencyKey: string, session?: ClientSession) {
    return this.model
      .findOne({ 'refunds.idempotencyKey': idempotencyKey })
      .session(session ?? null)
      .lean();
  }

  findByCreditTransferIdempotencyKey(
    idempotencyKey: string,
    session?: ClientSession,
  ) {
    return this.model
      .findOne({ 'creditTransfers.idempotencyKey': idempotencyKey })
      .session(session ?? null)
      .lean();
  }

  async allocateAmount(
    paymentId: string,
    amount: number,
    session?: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(paymentId),
          isDeleted: false,
          $expr: {
            $gte: [
              {
                $subtract: [
                  '$amount',
                  {
                    $add: [
                      { $ifNull: ['$allocatedAmount', 0] },
                      { $ifNull: ['$refundedAmount', 0] },
                      { $ifNull: ['$creditedAmount', 0] },
                    ],
                  },
                ],
              },
              amount,
            ],
          },
        },
        { $inc: { allocatedAmount: amount } },
        { new: true, session },
      )
      .lean();
  }

  async releaseAllocatedAmount(
    paymentNo: string,
    amount: number,
    session?: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          paymentNo,
          isDeleted: false,
          $expr: {
            $gte: [{ $ifNull: ['$allocatedAmount', 0] }, amount],
          },
        },
        { $inc: { allocatedAmount: -amount } },
        { new: true, session },
      )
      .lean();
  }
}
