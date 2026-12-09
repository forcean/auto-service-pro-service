import { Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import {
  EInvoiceItemType,
  EInvoiceStatus,
  EPaymentMethod,
} from 'src/routes/billing/enums/billing.enum';
import { EPartIssueStatus } from 'src/routes/part-issue/enums/part-issue.enum';
import { EQuotationStatus } from 'src/routes/quotation/enums/quotation.enum';
import { ETaskStatus, ETaskType } from 'src/routes/task/enums/task.enum';
import { EWorkOrderStatus } from 'src/routes/work-order/enums/work-order.enum';
import { AuthUser } from 'src/types/user.type';
import { AppointmentEntity } from 'src/repository/appointment/appointment.schema';
import { InvoiceEntity } from 'src/repository/invoice/invoice.schema';
import { PartIssueEntity } from 'src/repository/part-issue/part-issue.schema';
import { ProductsEntity } from 'src/repository/products/products.schema';
import { QuotationEntity } from 'src/repository/quotation/quotation.schema';
import { StockEntity } from 'src/repository/stock/stock.schema';
import { WorkOrderTaskEntity } from 'src/repository/work-order-task/work-order-task.schema';
import { WorkOrderPaymentEntity } from 'src/repository/work-order-payment/work-order-payment.schema';
import { StockMovementEntity } from 'src/repository/stock-movement/stock-movement.schema';
import { WorkOrderEntity } from 'src/repository/work-order/work-order.schema';
import { EUserRole } from 'src/common/dto/roles.enum';

type AmountByMethod = { _id: EPaymentMethod; amount: number; count: number };

type DashboardQueue = {
  key: string;
  label: string;
  description: string;
  count: number;
  href: string;
  tone: 'slate' | 'sky' | 'amber' | 'rose' | 'emerald' | 'violet';
};

type DashboardSharedState = {
  appointments: {
    scheduledTotal: number;
    customerAppointments: number;
    vehicleDropOffs: number;
    vehiclePickups: number;
    waitingForCheckIn: number;
  };
  arrivals: { checkedInToday: number };
  workOrders: {
    inWorkshop: number;
    blocked: number;
    readyForDelivery: number;
    overdue: number;
  };
};

type ActivityRow = {
  id: string;
  category: 'APPOINTMENT' | 'WORK_ORDER';
  title: string;
  detail: string;
  occurredAt: Date;
  href: string;
};

type AppointmentActivityDocument = {
  _id: Types.ObjectId;
  appointmentType:
    | 'CUSTOMER_APPOINTMENT'
    | 'VEHICLE_DROPOFF'
    | 'VEHICLE_PICKUP';
  status: string;
  appointmentAt: Date;
  customerName?: string;
  updatedAt?: Date;
};

type WorkOrderActivityDocument = {
  _id: Types.ObjectId;
  workOrderNo: string;
  status: string;
  vehicleId?: {
    firstname?: string;
    lastname?: string;
    billingName?: string;
  } | null;
  updatedAt?: Date;
};

@Injectable()
export class OperationsRepository {
  constructor(
    @InjectModel(InvoiceEntity.name, 'autoservice')
    private readonly invoiceModel: Model<InvoiceEntity>,
    @InjectModel(ProductsEntity.name, 'autoservice')
    private readonly productModel: Model<ProductsEntity>,
    @InjectModel(WorkOrderTaskEntity.name, 'autoservice')
    private readonly taskModel: Model<WorkOrderTaskEntity>,
    @InjectModel(WorkOrderPaymentEntity.name, 'autoservice')
    private readonly workOrderPaymentModel: Model<WorkOrderPaymentEntity>,
    @InjectModel(AppointmentEntity.name, 'autoservice')
    private readonly appointmentModel: Model<AppointmentEntity>,
    @InjectModel(WorkOrderEntity.name, 'autoservice')
    private readonly workOrderModel: Model<WorkOrderEntity>,
    @InjectModel(PartIssueEntity.name, 'autoservice')
    private readonly partIssueModel: Model<PartIssueEntity>,
    @InjectModel(StockEntity.name, 'autoservice')
    private readonly stockModel: Model<StockEntity>,
    @InjectModel(QuotationEntity.name, 'autoservice')
    private readonly quotationModel: Model<QuotationEntity>,
    @InjectModel(StockMovementEntity.name, 'autoservice')
    @Optional()
    private readonly stockMovementModel?: Model<StockMovementEntity>,
  ) {}

  /**
   * Shared operating state for the Home page.  Scheduled appointments, actual
   * check-ins and current work-order states are deliberately counted from
   * different fields so that a booking is never presented as a vehicle that
   * has physically arrived at the workshop.
   */
  async getHomeDashboard(
    from: Date,
    to: Date,
    businessDate: string,
    user: AuthUser,
  ) {
    const now = new Date();
    const activeAppointmentFilter = {
      appointmentAt: { $gte: from, $lt: to },
      status: { $ne: 'CANCELLED' },
    };
    const activeWorkOrderFilter = {
      isDeleted: false,
      status: {
        $nin: [EWorkOrderStatus.COMPLETED, EWorkOrderStatus.CANCELLED],
      },
    };

    const [
      scheduledTotal,
      customerAppointments,
      vehicleDropOffs,
      vehiclePickups,
      waitingForCheckIn,
      checkedInToday,
      inWorkshop,
      blocked,
      readyForDelivery,
      overdue,
      appointmentActivities,
      workOrderActivities,
    ] = await Promise.all([
      this.appointmentModel.countDocuments(activeAppointmentFilter),
      this.appointmentModel.countDocuments({
        ...activeAppointmentFilter,
        appointmentType: 'CUSTOMER_APPOINTMENT',
      }),
      this.appointmentModel.countDocuments({
        ...activeAppointmentFilter,
        appointmentType: 'VEHICLE_DROPOFF',
      }),
      this.appointmentModel.countDocuments({
        ...activeAppointmentFilter,
        appointmentType: 'VEHICLE_PICKUP',
      }),
      this.appointmentModel.countDocuments({
        ...activeAppointmentFilter,
        appointmentType: 'VEHICLE_DROPOFF',
        status: 'BOOKED',
      }),
      this.appointmentModel.countDocuments({
        queueDate: businessDate,
        status: { $in: ['CHECKED_IN', 'COMPLETED'] },
      }),
      this.workOrderModel.countDocuments({
        isDeleted: false,
        status: {
          $nin: [
            EWorkOrderStatus.READY_DELIVERY,
            EWorkOrderStatus.COMPLETED,
            EWorkOrderStatus.CANCELLED,
          ],
        },
      }),
      this.countBlockedWorkOrders(),
      this.workOrderModel.countDocuments({
        isDeleted: false,
        status: EWorkOrderStatus.READY_DELIVERY,
      }),
      this.workOrderModel.countDocuments({
        ...activeWorkOrderFilter,
        expectedFinishDate: { $exists: true, $lt: now },
      }),
      this.appointmentModel
        .find(activeAppointmentFilter)
        .sort({ updatedAt: -1 })
        .limit(5)
        .select({
          appointmentType: 1,
          status: 1,
          appointmentAt: 1,
          customerName: 1,
          updatedAt: 1,
        })
        .lean<AppointmentActivityDocument[]>(),
      this.workOrderModel
        .find({ isDeleted: false, updatedAt: { $gte: from, $lt: to } })
        .sort({ updatedAt: -1 })
        .limit(5)
        .select({ workOrderNo: 1, status: 1, vehicleId: 1, updatedAt: 1 })
        .populate({
          path: 'vehicleId',
          select: 'firstname lastname billingName',
        })
        .lean<WorkOrderActivityDocument[]>(),
    ]);

    const shared: DashboardSharedState = {
      appointments: {
        scheduledTotal,
        customerAppointments,
        vehicleDropOffs,
        vehiclePickups,
        waitingForCheckIn,
      },
      arrivals: { checkedInToday },
      workOrders: { inWorkshop, blocked, readyForDelivery, overdue },
    };

    const activities = this.toRecentActivities(
      appointmentActivities,
      workOrderActivities,
    );
    return {
      businessDate,
      shared,
      activities,
      myWork: await this.getRoleWorkspace(user, shared, from, to),
    };
  }

  async getActiveTechnicianWorkload() {
    const now = new Date();
    return this.taskModel
      .aggregate<{
        mechanicId: string;
        mechanicName: string;
        activeTasks: number;
        estimatedMinutes: number;
        overdueTasks: number;
      }>([
        {
          $match: {
            isDeleted: false,
            status: { $nin: [ETaskStatus.FINISHED, ETaskStatus.CANCELLED] },
            taskType: { $ne: ETaskType.GROUP },
            mechanics: { $exists: true, $ne: [] },
          },
        },
        {
          $set: {
            mechanicCount: {
              $max: [{ $size: { $ifNull: ['$mechanics', []] } }, 1],
            },
          },
        },
        { $unwind: '$mechanics' },
        { $match: { 'mechanics.mechanicId': { $exists: true, $ne: null } } },
        {
          $lookup: {
            from: 'work_orders',
            localField: 'workOrderNo',
            foreignField: 'workOrderNo',
            as: 'workOrder',
          },
        },
        { $unwind: '$workOrder' },
        {
          $match: {
            'workOrder.isDeleted': false,
            'workOrder.status': {
              $nin: [EWorkOrderStatus.COMPLETED, EWorkOrderStatus.CANCELLED],
            },
          },
        },
        {
          $group: {
            _id: '$mechanics.mechanicId',
            mechanicName: { $first: '$mechanics.mechanicName' },
            activeTasks: { $sum: 1 },
            estimatedMinutes: {
              $sum: {
                $divide: [
                  { $ifNull: ['$estimateMinute', 0] },
                  '$mechanicCount',
                ],
              },
            },
            overdueTasks: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      {
                        $ne: [{ $ifNull: ['$plannedFinishDate', null] }, null],
                      },
                      { $lt: ['$plannedFinishDate', now] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
        {
          $project: {
            _id: 0,
            mechanicId: { $toString: '$_id' },
            mechanicName: { $ifNull: ['$mechanicName', 'ไม่ระบุช่าง'] },
            activeTasks: 1,
            estimatedMinutes: 1,
            overdueTasks: 1,
          },
        },
        { $sort: { estimatedMinutes: -1, mechanicName: 1 } },
      ])
      .exec();
  }

  async getBlockedTaskReasonSummary() {
    return this.taskModel
      .aggregate<{
        reason: string;
        taskCount: number;
        sampleWorkOrderNos: string[];
      }>([
        {
          $match: {
            isDeleted: false,
            taskType: { $ne: ETaskType.GROUP },
            status: ETaskStatus.PAUSED,
          },
        },
        {
          $lookup: {
            from: 'work_orders',
            localField: 'workOrderNo',
            foreignField: 'workOrderNo',
            as: 'workOrder',
          },
        },
        { $unwind: '$workOrder' },
        {
          $match: {
            'workOrder.isDeleted': false,
            'workOrder.status': {
              $nin: [EWorkOrderStatus.COMPLETED, EWorkOrderStatus.CANCELLED],
            },
          },
        },
        {
          $group: {
            _id: { $ifNull: ['$blockedReason', 'OTHER'] },
            taskCount: { $sum: 1 },
            workOrderNos: { $addToSet: '$workOrderNo' },
          },
        },
        {
          $project: {
            _id: 0,
            reason: '$_id',
            taskCount: 1,
            sampleWorkOrderNos: { $slice: ['$workOrderNos', 5] },
          },
        },
        { $sort: { taskCount: -1, reason: 1 } },
      ])
      .exec();
  }

  async getManagementTrend(from: Date, to: Date) {
    const [appointments, deliveredWorkOrders, invoices] = await Promise.all([
      this.appointmentModel
        .aggregate<{ _id: string; count: number }>([
          {
            $match: {
              appointmentAt: { $gte: from, $lt: to },
              status: { $ne: 'CANCELLED' },
            },
          },
          {
            $group: {
              _id: {
                $dateToString: {
                  date: '$appointmentAt',
                  format: '%Y-%m-%d',
                  timezone: 'Asia/Bangkok',
                },
              },
              count: { $sum: 1 },
            },
          },
        ])
        .exec(),
      this.workOrderModel
        .aggregate<{
          _id: string;
          count: number;
          workOrderNos: string[];
        }>([
          {
            $match: {
              isDeleted: false,
              status: EWorkOrderStatus.COMPLETED,
              deliveredAt: { $gte: from, $lt: to },
            },
          },
          { $sort: { deliveredAt: -1 } },
          {
            $group: {
              _id: {
                $dateToString: {
                  date: '$deliveredAt',
                  format: '%Y-%m-%d',
                  timezone: 'Asia/Bangkok',
                },
              },
              count: { $sum: 1 },
              workOrderNos: { $push: '$workOrderNo' },
            },
          },
          {
            $project: {
              count: 1,
              workOrderNos: { $slice: ['$workOrderNos', 5] },
            },
          },
        ])
        .exec(),
      this.invoiceModel
        .aggregate<{ _id: string; count: number; total: number }>([
          {
            $match: {
              isDeleted: false,
              status: { $ne: EInvoiceStatus.VOID },
              createdAt: { $gte: from, $lt: to },
            },
          },
          {
            $group: {
              _id: {
                $dateToString: {
                  date: '$createdAt',
                  format: '%Y-%m-%d',
                  timezone: 'Asia/Bangkok',
                },
              },
              count: { $sum: 1 },
              total: { $sum: { $ifNull: ['$grandTotal', 0] } },
            },
          },
        ])
        .exec(),
    ]);

    return { appointments, deliveredWorkOrders, invoices };
  }

  async getDailyReport(from: Date, to: Date) {
    const salesFilter = {
      isDeleted: false,
      status: { $ne: EInvoiceStatus.VOID },
      createdAt: { $gte: from, $lt: to },
    };
    const paymentFilter = { isDeleted: false };

    const [
      invoices,
      payments,
      prepaymentReceipts,
      refunds,
      prepaymentRefunds,
      technicianRows,
    ] = await Promise.all([
      this.invoiceModel
        .find(salesFilter)
        .select({
          invoiceNo: 1,
          partTotal: 1,
          laborTotal: 1,
          serviceTotal: 1,
          discountAmount: 1,
          vatAmount: 1,
          grandTotal: 1,
          items: 1,
        })
        .lean(),
      this.invoiceModel.aggregate<AmountByMethod>([
        { $match: paymentFilter },
        { $unwind: '$payments' },
        { $match: { 'payments.paidAt': { $gte: from, $lt: to } } },
        {
          $group: {
            _id: '$payments.method',
            amount: { $sum: '$payments.amount' },
            count: { $sum: 1 },
          },
        },
      ]),
      this.workOrderPaymentModel.aggregate<AmountByMethod>([
        { $match: { isDeleted: false, paidAt: { $gte: from, $lt: to } } },
        {
          $group: {
            _id: '$method',
            amount: { $sum: '$amount' },
            count: { $sum: 1 },
          },
        },
      ]),
      this.invoiceModel.aggregate<AmountByMethod>([
        { $match: paymentFilter },
        { $unwind: '$refunds' },
        { $match: { 'refunds.refundedAt': { $gte: from, $lt: to } } },
        {
          $group: {
            _id: '$refunds.method',
            amount: { $sum: '$refunds.amount' },
            count: { $sum: 1 },
          },
        },
      ]),
      this.workOrderPaymentModel.aggregate<AmountByMethod>([
        { $match: { isDeleted: false } },
        { $unwind: '$refunds' },
        { $match: { 'refunds.refundedAt': { $gte: from, $lt: to } } },
        {
          $group: {
            _id: '$refunds.method',
            amount: { $sum: '$refunds.amount' },
            count: { $sum: 1 },
          },
        },
      ]),
      this.taskModel.aggregate<{
        mechanicId: string;
        mechanicName: string;
        completedTasks: number;
        allocatedMinutes: number;
        estimatedMinutes: number;
        reworkTasks: number;
      }>([
        {
          $match: {
            isDeleted: false,
            status: 'FINISHED',
            finishedAt: { $gte: from, $lt: to },
          },
        },
        {
          $set: {
            mechanicCount: {
              $max: [{ $size: { $ifNull: ['$mechanics', []] } }, 1],
            },
          },
        },
        { $unwind: { path: '$mechanics', preserveNullAndEmptyArrays: true } },
        {
          $group: {
            _id: {
              $ifNull: [
                '$mechanics.mechanicId',
                {
                  $concat: [
                    'legacy:',
                    { $ifNull: ['$mechanics.mechanicName', 'ไม่ระบุช่าง'] },
                  ],
                },
              ],
            },
            mechanicName: {
              $first: { $ifNull: ['$mechanics.mechanicName', 'ไม่ระบุช่าง'] },
            },
            completedTasks: { $sum: 1 },
            allocatedMinutes: {
              $sum: {
                $divide: [{ $ifNull: ['$actualMinute', 0] }, '$mechanicCount'],
              },
            },
            estimatedMinutes: {
              $sum: {
                $divide: [
                  { $ifNull: ['$estimateMinute', 0] },
                  '$mechanicCount',
                ],
              },
            },
            reworkTasks: {
              $sum: { $cond: [{ $eq: ['$isRework', true] }, 1, 0] },
            },
          },
        },
        {
          $project: {
            _id: 0,
            mechanicId: { $toString: '$_id' },
            mechanicName: 1,
            completedTasks: 1,
            allocatedMinutes: 1,
            estimatedMinutes: 1,
            reworkTasks: 1,
          },
        },
        {
          $sort: { completedTasks: -1, allocatedMinutes: -1, mechanicName: 1 },
        },
      ]),
    ]);

    const issueNos = Array.from(
      new Set(
        invoices.flatMap((invoice) =>
          invoice.items
            .filter((item) => item.itemType === EInvoiceItemType.PART)
            .flatMap((item) =>
              item.sourcePartIssueNos?.length
                ? item.sourcePartIssueNos
                : item.sourcePartIssueNo
                  ? [item.sourcePartIssueNo]
                  : [],
            ),
        ),
      ),
    );
    const issueMovements =
      issueNos.length && this.stockMovementModel
        ? await this.stockMovementModel
            .find({
              referenceType: 'PART_ISSUE',
              referenceId: { $in: issueNos },
              movementType: 'ISSUE',
            })
            .select({ productId: 1, referenceId: 1, quantity: 1, unitCost: 1 })
            .lean()
        : [];
    const costByIssueProduct = new Map<
      string,
      { cost: number; quantity: number; complete: boolean }
    >();
    for (const movement of issueMovements) {
      const key = `${movement.referenceId}:${String(movement.productId)}`;
      const current = costByIssueProduct.get(key) ?? {
        cost: 0,
        quantity: 0,
        complete: true,
      };
      current.quantity += movement.quantity;
      if (movement.unitCost === undefined || movement.unitCost <= 0)
        current.complete = false;
      else current.cost += movement.quantity * movement.unitCost;
      costByIssueProduct.set(key, current);
    }

    let missingPartCostInvoices = 0;
    const partCostByInvoice = new Map<string, number>();
    const costCompleteByInvoice = new Map<string, boolean>();
    for (const invoice of invoices) {
      const productIssueKeys = new Set<string>();
      const billedQuantityByProduct = new Map<string, number>();
      const issueNosByProduct = new Map<string, Set<string>>();
      let invoicePartCost = 0;
      let complete = true;
      for (const item of invoice.items) {
        if (item.itemType !== EInvoiceItemType.PART) continue;
        if (!item.productId) {
          complete = false;
          continue;
        }
        const productId = String(item.productId);
        billedQuantityByProduct.set(
          productId,
          (billedQuantityByProduct.get(productId) ?? 0) + item.quantity,
        );
        const sourceIssueNos = item.sourcePartIssueNos?.length
          ? item.sourcePartIssueNos
          : item.sourcePartIssueNo
            ? [item.sourcePartIssueNo]
            : [];
        if (!sourceIssueNos.length) {
          complete = false;
          continue;
        }
        const productIssueNos =
          issueNosByProduct.get(productId) ?? new Set<string>();
        sourceIssueNos.forEach((issueNo) => productIssueNos.add(issueNo));
        issueNosByProduct.set(productId, productIssueNos);
        for (const issueNo of sourceIssueNos) {
          const key = `${issueNo}:${productId}`;
          if (productIssueKeys.has(key)) continue;
          productIssueKeys.add(key);
          const movementCost = costByIssueProduct.get(key);
          if (!movementCost?.complete) complete = false;
          if (movementCost) invoicePartCost += movementCost.cost;
        }
      }
      for (const [productId, sourceIssueNos] of issueNosByProduct) {
        const issuedQuantity = [...sourceIssueNos].reduce(
          (sum, issueNo) =>
            sum +
            (costByIssueProduct.get(`${issueNo}:${productId}`)?.quantity ?? 0),
          0,
        );
        if (
          Math.abs(
            issuedQuantity - (billedQuantityByProduct.get(productId) ?? 0),
          ) > 0.005
        ) {
          complete = false;
        }
      }
      if (!complete) missingPartCostInvoices += 1;
      partCostByInvoice.set(String(invoice._id), invoicePartCost);
      costCompleteByInvoice.set(String(invoice._id), complete);
    }

    const sales = invoices.reduce(
      (total, invoice) => ({
        invoiceCount: total.invoiceCount + 1,
        partSales: total.partSales + (invoice.partTotal ?? 0),
        laborSales: total.laborSales + (invoice.laborTotal ?? 0),
        serviceSales: total.serviceSales + (invoice.serviceTotal ?? 0),
        discount: total.discount + (invoice.discountAmount ?? 0),
        vat: total.vat + (invoice.vatAmount ?? 0),
        total: total.total + (invoice.grandTotal ?? 0),
        partCostEstimate:
          total.partCostEstimate +
          (partCostByInvoice.get(String(invoice._id)) ?? 0),
        costDataComplete:
          total.costDataComplete &&
          (costCompleteByInvoice.get(String(invoice._id)) ?? false),
        netSalesExcludingVat:
          total.netSalesExcludingVat +
          (invoice.partTotal ?? 0) +
          (invoice.laborTotal ?? 0) +
          (invoice.serviceTotal ?? 0) -
          (invoice.discountAmount ?? 0),
      }),
      {
        invoiceCount: 0,
        partSales: 0,
        laborSales: 0,
        serviceSales: 0,
        discount: 0,
        vat: 0,
        total: 0,
        partCostEstimate: 0,
        costDataComplete: true,
        netSalesExcludingVat: 0,
      },
    );

    const methods = Object.values(EPaymentMethod).reduce<
      Record<string, number>
    >((result, method) => ({ ...result, [method]: 0 }), {});
    const refundsByMethod = { ...methods };
    let unclassifiedRefunds = 0;
    for (const row of [...payments, ...prepaymentReceipts]) {
      if (row._id && methods[row._id] !== undefined)
        methods[row._id] += row.amount;
    }
    for (const row of [...refunds, ...prepaymentRefunds]) {
      if (row._id && refundsByMethod[row._id] !== undefined)
        refundsByMethod[row._id] += row.amount;
      else unclassifiedRefunds += row.amount;
    }

    const totalReceived = Object.values(methods).reduce(
      (sum, amount) => sum + amount,
      0,
    );
    const totalRefunded =
      Object.values(refundsByMethod).reduce((sum, amount) => sum + amount, 0) +
      unclassifiedRefunds;
    return {
      sales: {
        ...sales,
        partCostEstimate: sales.costDataComplete
          ? sales.partCostEstimate
          : null,
        netAfterPartCostEstimate: sales.costDataComplete
          ? sales.netSalesExcludingVat - sales.partCostEstimate
          : null,
        costDataComplete: sales.costDataComplete,
        missingPartCostInvoices,
        costBasis: 'ISSUE_TIME_MOVING_AVERAGE',
      },
      receipts: {
        totalReceived,
        byMethod: methods,
        paymentCount: [...payments, ...prepaymentReceipts].reduce(
          (sum, row) => sum + row.count,
          0,
        ),
      },
      refunds: {
        totalRefunded,
        byMethod: refundsByMethod,
        unclassifiedRefunds,
      },
      cashDrawer: {
        cashPayments: methods[EPaymentMethod.CASH] ?? 0,
        cashRefunds: refundsByMethod[EPaymentMethod.CASH] ?? 0,
        unclassifiedRefunds,
      },
      technicians: technicianRows.map((row) => ({
        mechanicId: row.mechanicId,
        mechanicName: row.mechanicName,
        completedTasks: row.completedTasks,
        allocatedMinutes: Math.round(row.allocatedMinutes),
        estimatedMinutes: Math.round(row.estimatedMinutes),
        reworkTasks: row.reworkTasks,
      })),
    };
  }

  private async getRoleWorkspace(
    user: AuthUser,
    shared: DashboardSharedState,
    from: Date,
    to: Date,
  ) {
    const workspace = {
      role: user.role,
      title: 'งานของฉัน',
      description: 'รายการที่ควรติดตามตามหน้าที่ของคุณในวันนี้',
      assignmentMode: false,
      queues: [] as DashboardQueue[],
    };

    switch (user.role as EUserRole) {
      case EUserRole.Mechanic:
        return {
          ...workspace,
          title: 'งานที่ฉันรับผิดชอบ',
          description: 'เริ่มงาน อัปเดตความคืบหน้า และดูงานที่ต้องรีบจัดการ',
          assignmentMode: true,
          queues: await this.getMechanicQueues(user),
        };
      case EUserRole.StockController: {
        const [pendingPartIssues, lowStock] = await Promise.all([
          this.partIssueModel.countDocuments({
            isDeleted: false,
            status: {
              $in: [
                EPartIssueStatus.REQUESTED,
                EPartIssueStatus.RESERVED,
                EPartIssueStatus.PARTIAL,
              ],
            },
          }),
          this.stockModel.countDocuments({
            isDeleted: false,
            $expr: {
              $lte: [
                { $subtract: ['$quantity', { $ifNull: ['$reserved', 0] }] },
                { $ifNull: ['$minStock', 5] },
              ],
            },
          }),
        ]);
        return {
          ...workspace,
          title: 'คิวงานคลังวันนี้',
          description: 'จัดการอะไหล่ที่รอจอง รอจ่าย และรายการที่ต้องเติมสต็อก',
          queues: [
            this.queue(
              'PART_ISSUES',
              'รายการรอจัดอะไหล่',
              'รอจองหรือยืนยันจ่ายอะไหล่ให้หน้างาน',
              pendingPartIssues,
              '/portal/stock/part-issues',
              'amber',
            ),
            this.queue(
              'LOW_STOCK',
              'อะไหล่ใกล้หมด',
              'จำนวนคงเหลือถึงจุดที่ควรสั่งเพิ่ม',
              lowStock,
              '/portal/stock/notifications',
              'rose',
            ),
          ],
        };
      }
      case EUserRole.Accountant: {
        const [unpaidInvoices, refundReview] = await Promise.all([
          this.invoiceModel.countDocuments({
            isDeleted: false,
            status: {
              $in: [
                EInvoiceStatus.ISSUED,
                EInvoiceStatus.PARTIALLY_PAID,
                EInvoiceStatus.PARTIALLY_REFUNDED,
              ],
            },
          }),
          this.invoiceModel.countDocuments({
            isDeleted: false,
            status: {
              $in: [EInvoiceStatus.PARTIALLY_REFUNDED, EInvoiceStatus.REFUNDED],
            },
          }),
        ]);
        return {
          ...workspace,
          title: 'คิวเอกสารการเงิน',
          description: 'ติดตามยอดรับชำระ คืนเงิน และเอกสารที่ยังปิดไม่ครบ',
          queues: [
            this.queue(
              'OUTSTANDING_INVOICES',
              'ยอดที่ยังรับเงินไม่ครบ',
              'ใบแจ้งหนี้ที่ยังต้องรับชำระหรือกระทบยอด',
              unpaidInvoices,
              '/portal/billing',
              'amber',
            ),
            this.queue(
              'REFUND_REVIEW',
              'รายการคืนเงินที่ต้องตรวจ',
              'เอกสารที่มีการคืนเงินเพื่อใช้ตรวจสอบ',
              refundReview,
              '/portal/billing/payment',
              'violet',
            ),
          ],
        };
      }
      case EUserRole.Sale: {
        const [waitingApproval, customerSchedules] = await Promise.all([
          this.quotationModel.countDocuments({
            isDeleted: false,
            isLatest: true,
            status: {
              $in: [
                EQuotationStatus.WAITING_APPROVAL,
                EQuotationStatus.PENDING_APPROVAL,
              ],
            },
          }),
          this.appointmentModel.countDocuments({
            appointmentType: 'CUSTOMER_APPOINTMENT',
            status: 'BOOKED',
            appointmentAt: { $gte: from, $lt: to },
          }),
        ]);
        return {
          ...workspace,
          title: 'คิวติดต่อลูกค้า',
          description: 'ติดตามการตอบรับราคาและนัดหมายที่ต้องติดต่อกลับ',
          queues: [
            this.queue(
              'QUOTATION_APPROVAL',
              'รอลูกค้าตอบรับราคา',
              'ใบเสนอราคาที่ยังรอการตัดสินใจจากลูกค้า',
              waitingApproval,
              '/portal/repair/quotation',
              'amber',
            ),
            this.queue(
              'CUSTOMER_APPOINTMENTS',
              'นัดหมายที่ต้องติดตาม',
              'นัดคุยและนัดเข้ารับบริการที่ยังไม่จบ',
              customerSchedules,
              '/portal/landing',
              'sky',
            ),
          ],
        };
      }
      case EUserRole.Manager:
        return {
          ...workspace,
          title: 'จุดที่ต้องตัดสินใจ',
          description:
            'ดูงานที่ต้องปลดล็อก งานเสี่ยงเกินกำหนด และรถที่พร้อมส่งมอบ',
          queues: [
            this.queue(
              'BLOCKED_TASKS',
              'งานที่ต้องปลดล็อก',
              'งานที่รออะไหล่ การอนุมัติ หรือลูกค้า',
              shared.workOrders.blocked,
              '/portal/repair/team-assignment',
              'rose',
            ),
            this.queue(
              'OVERDUE_WORK_ORDERS',
              'งานเสี่ยงเกินกำหนด',
              'ใบงานที่ยังเปิดอยู่หลังวันกำหนดส่ง',
              shared.workOrders.overdue,
              '/portal/repair/team-assignment',
              'amber',
            ),
            this.queue(
              'MANAGEMENT_CONTROL',
              'ดูภาพรวมธุรกิจ',
              'รายได้ เงินรับจริง และสถานการณ์หน้างาน',
              1,
              '/portal/operations/control-center',
              'violet',
            ),
          ],
        };
      case EUserRole.SystemOwner:
      case EUserRole.Admin:
        return {
          ...workspace,
          title: 'ภาพรวมที่ต้องติดตาม',
          description: 'ดูงานที่ต้องปลดล็อก รถพร้อมส่งมอบ และสัญญาณสำคัญของอู่',
          queues: [
            this.queue(
              'BLOCKED_TASKS',
              'งานที่ต้องปลดล็อก',
              'งานที่หยุดและต้องปลดล็อกการทำงาน',
              shared.workOrders.blocked,
              '/portal/repair/team-assignment',
              'rose',
            ),
            this.queue(
              'READY_DELIVERY',
              'รถพร้อมส่งมอบ',
              'งานที่พร้อมนัดลูกค้ามารับรถหรือส่งมอบ',
              shared.workOrders.readyForDelivery,
              '/portal/billing',
              'emerald',
            ),
            this.queue(
              'MANAGEMENT_CONTROL',
              'ดูภาพรวมธุรกิจ',
              'รายได้ เงินรับจริง และสถานการณ์หน้างาน',
              1,
              '/portal/operations/control-center',
              'violet',
            ),
          ],
        };
      default:
        return {
          ...workspace,
          queues: [
            this.queue(
              'TODAY',
              'สถานการณ์อู่วันนี้',
              'ดูนัดหมาย รถเข้า และคิวพร้อมส่งมอบ',
              shared.appointments.scheduledTotal,
              '/portal/landing',
              'sky',
            ),
          ],
        };
    }
  }

  private async countBlockedWorkOrders(): Promise<number> {
    const modelWithAggregate = this.taskModel as unknown as {
      aggregate?: <T>(pipeline: unknown[]) => Promise<T[]>;
    };
    if (typeof modelWithAggregate.aggregate !== 'function') {
      // Keeps repository doubles and older adapters compatible; the real
      // Mongoose model uses the distinct-work-order aggregation below.
      return this.taskModel.countDocuments({
        isDeleted: false,
        status: ETaskStatus.PAUSED,
      });
    }

    const rows = await modelWithAggregate.aggregate.call(this.taskModel, [
      { $match: { isDeleted: false, status: ETaskStatus.PAUSED } },
      {
        $lookup: {
          from: 'work_orders',
          localField: 'workOrderNo',
          foreignField: 'workOrderNo',
          as: 'workOrder',
        },
      },
      { $unwind: '$workOrder' },
      {
        $match: {
          'workOrder.isDeleted': false,
          'workOrder.status': {
            $nin: [EWorkOrderStatus.COMPLETED, EWorkOrderStatus.CANCELLED],
          },
        },
      },
      { $group: { _id: '$workOrderNo' } },
    ]);
    return rows.length;
  }

  private async getMechanicQueues(user: AuthUser): Promise<DashboardQueue[]> {
    const userId = user.id?.trim();
    const mechanicIds =
      userId && Types.ObjectId.isValid(userId)
        ? [userId, new Types.ObjectId(userId)]
        : userId
          ? [userId]
          : [];
    const assignedFilter = mechanicIds.length
      ? {
          isDeleted: false,
          taskType: { $ne: ETaskType.GROUP },
          'mechanics.mechanicId': { $in: mechanicIds },
        }
      : { _id: { $exists: false } };
    const [active, blocked, overdue] = await Promise.all([
      this.taskModel.countDocuments({
        ...assignedFilter,
        status: { $nin: [ETaskStatus.FINISHED, ETaskStatus.CANCELLED] },
      }),
      this.taskModel.countDocuments({
        ...assignedFilter,
        status: ETaskStatus.PAUSED,
      }),
      this.taskModel.countDocuments({
        ...assignedFilter,
        status: { $nin: [ETaskStatus.FINISHED, ETaskStatus.CANCELLED] },
        plannedFinishDate: { $exists: true, $lt: new Date() },
      }),
    ]);
    return [
      this.queue(
        'MY_ACTIVE_TASKS',
        'งานที่รับผิดชอบ',
        'รายการ Task ที่ยังไม่เสร็จสิ้น',
        active,
        '/portal/repair/my-assignment',
        'sky',
      ),
      this.queue(
        'MY_BLOCKED_TASKS',
        'งานที่ติดปัญหา',
        'งานที่ต้องอัปเดตหรือขอความช่วยเหลือ',
        blocked,
        '/portal/repair/my-assignment',
        'rose',
      ),
      this.queue(
        'MY_OVERDUE_TASKS',
        'งานเกินกำหนด',
        'กำหนดเสร็จผ่านไปแล้วแต่ยังไม่ปิด',
        overdue,
        '/portal/repair/my-assignment',
        'amber',
      ),
    ];
  }

  private toRecentActivities(
    appointments: AppointmentActivityDocument[],
    workOrders: WorkOrderActivityDocument[],
  ): ActivityRow[] {
    const appointmentTypeLabel: Record<
      AppointmentActivityDocument['appointmentType'],
      string
    > = {
      CUSTOMER_APPOINTMENT: 'นัดหมายลูกค้า',
      VEHICLE_DROPOFF: 'นัดรับรถเข้า',
      VEHICLE_PICKUP: 'นัดรับรถ',
    };
    const rows: ActivityRow[] = [
      ...appointments.map((appointment) => ({
        id: `appointment-${appointment._id.toString()}`,
        category: 'APPOINTMENT' as const,
        title: appointmentTypeLabel[appointment.appointmentType],
        detail: `${appointment.customerName?.trim() || 'ไม่ระบุชื่อลูกค้า'} · สถานะ: ${this.appointmentStatusLabel(appointment.status)}`,
        occurredAt: appointment.updatedAt ?? appointment.appointmentAt,
        href: '/portal/landing',
      })),
      ...workOrders.map((workOrder) => {
        const vehicle = workOrder.vehicleId;
        const customerName =
          vehicle?.billingName?.trim() ||
          [vehicle?.firstname, vehicle?.lastname]
            .filter(Boolean)
            .join(' ')
            .trim() ||
          'ไม่ระบุชื่อลูกค้า';
        return {
          id: `work-order-${workOrder._id.toString()}`,
          category: 'WORK_ORDER' as const,
          title: 'อัปเดตใบสั่งงาน',
          detail: `${customerName} · ${workOrder.workOrderNo} · ${this.workOrderStatusLabel(workOrder.status)}`,
          occurredAt: workOrder.updatedAt ?? new Date(0),
          href: `/portal/repair/work-orders/${workOrder.workOrderNo}`,
        };
      }),
    ];
    return rows
      .sort(
        (left, right) => right.occurredAt.getTime() - left.occurredAt.getTime(),
      )
      .slice(0, 6);
  }

  private queue(
    key: string,
    label: string,
    description: string,
    count: number,
    href: string,
    tone: DashboardQueue['tone'],
  ): DashboardQueue {
    return { key, label, description, count, href, tone };
  }

  private appointmentStatusLabel(status: string): string {
    return (
      {
        BOOKED: 'นัดหมายแล้ว',
        CHECKED_IN: 'เช็กอินแล้ว',
        COMPLETED: 'เสร็จสิ้น',
        NO_SHOW: 'ไม่มาตามนัด',
        CANCELLED: 'ยกเลิก',
      }[status] ?? status
    );
  }

  private workOrderStatusLabel(status: string): string {
    return (
      {
        WAITING_ASSIGNMENT: 'รอมอบหมาย',
        IN_PROGRESS: 'กำลังซ่อม',
        WAITING_QC: 'รอตรวจ QC',
        REWORK: 'รอแก้ไขงาน',
        HOLD: 'พักงาน',
        READY_DELIVERY: 'พร้อมส่งมอบ',
        COMPLETED: 'ปิดงานแล้ว',
      }[status] ?? status
    );
  }
}
