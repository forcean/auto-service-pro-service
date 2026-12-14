import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, FilterQuery, Model, Types } from 'mongoose';
import {
  PurchaseOrderDocument,
  PurchaseOrderEntity,
  PurchaseOrderReceipt,
  PurchaseOrderStatus,
} from './purchase-order.schema';
import { searchPattern } from 'src/common/utils/regex.util';

@Injectable()
export class PurchaseOrderRepository {
  constructor(
    @InjectModel(PurchaseOrderEntity.name, 'autoservice')
    private readonly model: Model<PurchaseOrderDocument>,
  ) {}

  startSession() {
    return this.model.db.startSession();
  }

  async create(data: PurchaseOrderEntity) {
    const [purchaseOrder] = await this.model.create([data]);
    return purchaseOrder.toObject();
  }

  list(query: {
    page: number;
    limit: number;
    skip: number;
    search?: string;
    status?: string;
    supplierId?: string;
  }) {
    const filter: FilterQuery<PurchaseOrderEntity> = {};
    if (query.status) filter.status = query.status;
    if (query.supplierId && Types.ObjectId.isValid(query.supplierId)) {
      filter.supplierId = new Types.ObjectId(query.supplierId);
    }
    const search = query.search?.trim();
    if (search) {
      const pattern = { $regex: searchPattern(search), $options: 'i' };
      filter.$or = [
        { poNo: pattern },
        { note: pattern },
        { 'items.sku': pattern },
        { 'items.description': pattern },
      ];
    }

    return Promise.all([
      this.model
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(query.skip)
        .limit(query.limit)
        .populate('supplierId', 'name')
        .lean(),
      this.model.countDocuments(filter),
    ]).then(([data, total]) => ({
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
      data,
    }));
  }

  async getSupplierLeadTimeStats(since: Date) {
    return this.model
      .aggregate<{
        supplierId: string;
        supplierName: string;
        completedOrders: number;
        averageLeadTimeDays: number;
        expectedDateOrders: number;
        onTimeOrders: number;
      }>([
        {
          $match: {
            status: 'RECEIVED',
            'receipts.receivedAt': { $gte: since },
          },
        },
        { $unwind: { path: '$receipts', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: {
              poNo: '$poNo',
              supplierId: '$supplierId',
              createdAt: '$createdAt',
              expectedDate: '$expectedDate',
            },
            completedAt: { $max: '$receipts.receivedAt' },
          },
        },
        {
          $match: {
            completedAt: { $gte: since },
            $expr: { $lte: ['$_id.createdAt', '$completedAt'] },
          },
        },
        {
          $project: {
            supplierId: '$_id.supplierId',
            leadTimeDays: {
              $divide: [
                { $subtract: ['$completedAt', '$_id.createdAt'] },
                86400000,
              ],
            },
            hasExpectedDate: {
              $cond: [
                { $ne: [{ $ifNull: ['$_id.expectedDate', null] }, null] },
                1,
                0,
              ],
            },
            onTime: {
              $cond: [
                {
                  $and: [
                    { $ne: [{ $ifNull: ['$_id.expectedDate', null] }, null] },
                    {
                      $lte: [
                        {
                          $dateToString: {
                            date: '$completedAt',
                            format: '%Y-%m-%d',
                            timezone: 'Asia/Bangkok',
                          },
                        },
                        {
                          $dateToString: {
                            date: '$_id.expectedDate',
                            format: '%Y-%m-%d',
                            timezone: 'Asia/Bangkok',
                          },
                        },
                      ],
                    },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
        {
          $group: {
            _id: '$supplierId',
            completedOrders: { $sum: 1 },
            averageLeadTimeDays: { $avg: '$leadTimeDays' },
            expectedDateOrders: { $sum: '$hasExpectedDate' },
            onTimeOrders: { $sum: '$onTime' },
          },
        },
        {
          $lookup: {
            from: 'suppliers',
            localField: '_id',
            foreignField: '_id',
            as: 'supplier',
          },
        },
        { $unwind: { path: '$supplier', preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 0,
            supplierId: { $toString: '$_id' },
            supplierName: { $ifNull: ['$supplier.name', 'ไม่ระบุ Supplier'] },
            completedOrders: 1,
            averageLeadTimeDays: 1,
            expectedDateOrders: 1,
            onTimeOrders: 1,
          },
        },
        { $sort: { averageLeadTimeDays: -1, supplierName: 1 } },
      ])
      .exec();
  }

  incomingByProduct() {
    const missingEtaFallback = new Date('9999-12-31T23:59:59.999Z');
    const todayInBangkok = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const startOfToday = new Date(`${todayInBangkok}T00:00:00.000+07:00`);
    return this.model
      .aggregate<{
        productId: string;
        incomingQuantity: number;
        overdueQuantity: number;
        purchaseOrderCount: number;
        expectedDate: Date | null;
      }>([
        { $match: { status: { $in: ['APPROVED', 'PARTIALLY_RECEIVED'] } } },
        { $unwind: '$items' },
        {
          $addFields: {
            remainingQuantity: {
              $max: [
                0,
                {
                  $subtract: [
                    '$items.quantity',
                    { $ifNull: ['$items.receivedQuantity', 0] },
                  ],
                },
              ],
            },
          },
        },
        { $match: { remainingQuantity: { $gt: 0 } } },
        {
          $addFields: {
            overdueQuantity: {
              $cond: [
                {
                  $lt: [
                    { $ifNull: ['$expectedDate', startOfToday] },
                    startOfToday,
                  ],
                },
                '$remainingQuantity',
                0,
              ],
            },
          },
        },
        {
          $group: {
            _id: '$items.productId',
            incomingQuantity: { $sum: '$remainingQuantity' },
            overdueQuantity: { $sum: '$overdueQuantity' },
            poNumbers: { $addToSet: '$poNo' },
            nextExpectedDate: {
              $min: {
                $cond: [
                  { $ne: [{ $ifNull: ['$expectedDate', null] }, null] },
                  '$expectedDate',
                  missingEtaFallback,
                ],
              },
            },
          },
        },
        {
          $project: {
            _id: 0,
            productId: { $toString: '$_id' },
            incomingQuantity: 1,
            overdueQuantity: 1,
            purchaseOrderCount: { $size: '$poNumbers' },
            expectedDate: {
              $cond: [
                { $eq: ['$nextExpectedDate', missingEtaFallback] },
                null,
                '$nextExpectedDate',
              ],
            },
          },
        },
      ])
      .exec();
  }

  overdueOrders(before: Date) {
    return this.model
      .find({
        status: { $in: ['APPROVED', 'PARTIALLY_RECEIVED'] },
        expectedDate: { $lt: before },
      })
      .select('poNo supplierId expectedDate status items')
      .populate('supplierId', 'name')
      .sort({ expectedDate: 1 })
      .lean();
  }

  findByNo(poNo: string, session?: ClientSession) {
    return this.model
      .findOne({ poNo })
      .session(session ?? null)
      .populate('supplierId', 'name')
      .lean();
  }

  changeStatus(
    poNo: string,
    from: PurchaseOrderStatus,
    to: PurchaseOrderStatus,
    fields: Record<string, unknown>,
  ) {
    return this.model
      .findOneAndUpdate(
        { poNo, status: from },
        { $set: { status: to, ...fields } },
        { new: true },
      )
      .lean();
  }

  receive(
    poNo: string,
    productId: string,
    quantity: number,
    expectedReceivedQuantity: number,
    status: PurchaseOrderStatus,
    receivedBy: string,
    allocations: PurchaseOrderReceipt['allocations'],
    idempotencyKey: string | undefined,
    session: ClientSession,
  ) {
    const productObjectId = new Types.ObjectId(productId);
    const expectedQuantityFilter =
      expectedReceivedQuantity === 0
        ? { $in: [0, null] }
        : expectedReceivedQuantity;

    return this.model
      .findOneAndUpdate(
        {
          poNo,
          ...(idempotencyKey
            ? { 'receipts.idempotencyKey': { $ne: idempotencyKey } }
            : {}),
          status: { $in: ['APPROVED', 'PARTIALLY_RECEIVED'] },
          items: {
            $elemMatch: {
              productId: productObjectId,
              receivedQuantity: expectedQuantityFilter,
              quantity: { $gte: expectedReceivedQuantity + quantity },
            },
          },
        },
        {
          $set: {
            'items.$.receivedQuantity': expectedReceivedQuantity + quantity,
            status,
          },
          $push: {
            receipts: {
              productId: productObjectId,
              quantity,
              ...(idempotencyKey ? { idempotencyKey } : {}),
              receivedAt: new Date(),
              receivedBy,
              allocations,
            },
          },
        },
        { new: true, session },
      )
      .lean();
  }

  setStatus(poNo: string, status: PurchaseOrderStatus, session: ClientSession) {
    return this.model.updateOne({ poNo }, { $set: { status } }, { session });
  }

  addPayment(
    poNo: string,
    payment: PurchaseOrderEntity['payments'][number],
    session: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          poNo,
          status: { $in: ['PARTIALLY_RECEIVED', 'RECEIVED'] },
          ...(payment.idempotencyKey
            ? { 'payments.idempotencyKey': { $ne: payment.idempotencyKey } }
            : {}),
        },
        { $inc: { paidAmount: payment.amount }, $push: { payments: payment } },
        { new: true, session },
      )
      .lean();
  }

  findByReceiptIdempotencyKey(idempotencyKey: string, session?: ClientSession) {
    return this.model
      .findOne({ 'receipts.idempotencyKey': idempotencyKey })
      .session(session ?? null)
      .lean();
  }

  findByPaymentIdempotencyKey(idempotencyKey: string, session?: ClientSession) {
    return this.model
      .findOne({ 'payments.idempotencyKey': idempotencyKey })
      .session(session ?? null)
      .lean();
  }
}
