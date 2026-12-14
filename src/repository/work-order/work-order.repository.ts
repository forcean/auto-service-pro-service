import { Injectable } from '@nestjs/common';
import { ClientSession, FilterQuery, Model, Types } from 'mongoose';
import { InjectModel } from '@nestjs/mongoose';

import { AuthUser } from 'src/types/user.type';
import { WorkOrderEntity, WorkOrderDocument } from './work-order.schema';
import {
  CLOSED_WORK_ORDER_STATUSES,
  EWorkOrderStatus,
  OPEN_WORK_ORDER_STATUSES,
} from 'src/routes/work-order/enums/work-order.enum';
import {
  CreateWorkOrderDto,
  GetWorkOrdersWithPaginationDto,
  UpdateWorkOrderDto,
} from 'src/routes/work-order/dtos/work-order.dto';
import { SortCriterial } from 'src/common/pipes/parse-sort.pipe';
import { IWorkOrderRecord } from 'src/routes/work-order/interfaces/work-order-record.interface';
import {
  CustomersVehicleEntity,
  VehicleOwnerSnapshot,
} from '../customers-vehicle/customers-vehicle.schema';
import { searchRegExp } from 'src/common/utils/regex.util';

type WorkOrderSystemFields = {
  appointmentId?: string;
  workOrderType?: 'STANDARD' | 'WARRANTY';
  billingExempt?: boolean;
  warrantyClaimId?: string;
  status?: EWorkOrderStatus;
  ownerSnapshot?: VehicleOwnerSnapshot;
};

type PopulatedVehicle = Record<string, unknown> & { customerId?: unknown };

function isPopulatedVehicle(value: unknown): value is PopulatedVehicle {
  return (
    typeof value === 'object' &&
    value !== null &&
    !(value instanceof Types.ObjectId)
  );
}

/**
 * Once a vehicle has changed hands, its work orders show the owner they were
 * opened for, not the new owner (F-040). While the owner is unchanged the
 * live vehicle data is kept, so corrected contact details still show.
 */
export function applyOwnerSnapshot<
  T extends { vehicleId?: unknown; ownerSnapshot?: VehicleOwnerSnapshot },
>(workOrder: T): T {
  const { ownerSnapshot, vehicleId } = workOrder;
  if (!ownerSnapshot?.customerId || !isPopulatedVehicle(vehicleId)) {
    return workOrder;
  }
  if (String(vehicleId.customerId) === String(ownerSnapshot.customerId)) {
    return workOrder;
  }
  return { ...workOrder, vehicleId: { ...vehicleId, ...ownerSnapshot } };
}

@Injectable()
export class WorkOrderRepository {
  constructor(
    @InjectModel(WorkOrderEntity.name, 'autoservice')
    private readonly model: Model<WorkOrderDocument>,
    @InjectModel(CustomersVehicleEntity.name, 'autoservice')
    private readonly customersVehicleModel: Model<any>,
  ) {}

  async createWorkOrder(
    payload: CreateWorkOrderDto,
    workOrderNo: string,
    user: AuthUser,
    session?: ClientSession,
    systemFields?: WorkOrderSystemFields,
  ) {
    const { $set: payloadWithAdvisor } = this.mapAdvisorPayload(payload);
    const [doc] = await this.model.create(
      [
        {
          ...payloadWithAdvisor,
          ...(payload.diagnosis?.trim()
            ? {
                diagnosisUpdatedAt: new Date(),
                diagnosisUpdatedBy: user.publicId,
              }
            : {}),
          ...(payload.inspections?.length
            ? {
                inspectionDataUpdatedAt: new Date(),
                inspectionDataUpdatedBy: user.publicId,
              }
            : {}),
          ...(systemFields?.appointmentId
            ? { appointmentId: new Types.ObjectId(systemFields.appointmentId) }
            : {}),
          ...(systemFields?.warrantyClaimId
            ? {
                warrantyClaimId: new Types.ObjectId(
                  systemFields.warrantyClaimId,
                ),
              }
            : {}),
          ...(systemFields?.workOrderType
            ? { workOrderType: systemFields.workOrderType }
            : {}),
          ...(systemFields?.billingExempt !== undefined
            ? { billingExempt: systemFields.billingExempt }
            : {}),
          ...(systemFields?.status ? { status: systemFields.status } : {}),
          ...(systemFields?.ownerSnapshot
            ? { ownerSnapshot: systemFields.ownerSnapshot }
            : {}),
          vehicleId: new Types.ObjectId(payload.vehicleId),
          workOrderNo,
          createdBy: user.publicId,
        },
      ],
      { session },
    );

    return doc;
  }

  async getById(id: string): Promise<IWorkOrderRecord | null> {
    const workOrder = await this.model
      .findOne({
        _id: new Types.ObjectId(id),
        isDeleted: false,
      })
      .populate('vehicleId')
      .populate({
        path: 'advisorId',
        select: '_id firstname lastname publicId role activeFlag',
      })
      .lean<IWorkOrderRecord>();
    return workOrder && applyOwnerSnapshot(workOrder);
  }

  async getByWorkOrderNo(workOrderNo: string, session?: ClientSession) {
    const workOrder = await this.model
      .findOne({
        workOrderNo,
        isDeleted: false,
      })
      .populate({
        path: 'vehicleId',
      })
      .populate({
        path: 'advisorId',
        select: '_id firstname lastname publicId role activeFlag',
      })
      .session(session ?? null)
      .lean();
    return workOrder && applyOwnerSnapshot(workOrder);
  }

  /** Serialises part-issue creation per work order (F-021). */
  async bumpPartIssueRevision(
    workOrderId: string,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.model.updateOne(
      { _id: new Types.ObjectId(workOrderId), isDeleted: false },
      { $inc: { partIssueRevision: 1 } },
      { session },
    );
    return result.matchedCount === 1;
  }

  /** Any work order that still counts as history for the vehicle (F-038). */
  async hasWorkOrderForVehicle(vehicleId: string): Promise<boolean> {
    const found = await this.model.exists({
      vehicleId: new Types.ObjectId(vehicleId),
      isDeleted: { $ne: true },
    });
    return found !== null;
  }

  /** Returns the number of the vehicle's open work order, if it has one. */
  async findOpenWorkOrderNoByVehicleId(
    vehicleId: string,
    session?: ClientSession,
  ): Promise<string | null> {
    const workOrder = await this.model
      .findOne({
        vehicleId: new Types.ObjectId(vehicleId),
        isDeleted: false,
        status: { $in: [...OPEN_WORK_ORDER_STATUSES] },
      })
      .select('workOrderNo')
      .session(session ?? null)
      .lean<{ workOrderNo: string }>();
    return workOrder?.workOrderNo ?? null;
  }

  /** True when any of the given work orders is still open. */
  async hasOpenWorkOrder(ids: Types.ObjectId[]): Promise<boolean> {
    if (!ids.length) {
      return false;
    }
    const found = await this.model.exists({
      _id: { $in: ids },
      isDeleted: false,
      status: { $in: [...OPEN_WORK_ORDER_STATUSES] },
    });
    return found !== null;
  }

  async exists(workOrderNo: string) {
    return this.model.exists({
      workOrderNo,
      isDeleted: false,
    });
  }

  async updateWorkOrder(
    workOrderNo: string,
    payload: UpdateWorkOrderDto,
    user: AuthUser,
    session?: ClientSession,
  ) {
    const payloadWithAdvisor = this.mapAdvisorPayload(payload);
    const update: Record<string, unknown> = {
      ...payloadWithAdvisor.$set,
      updatedBy: user.publicId,
      ...(payload.diagnosis !== undefined
        ? { diagnosisUpdatedAt: new Date(), diagnosisUpdatedBy: user.publicId }
        : {}),
      ...(payload.inspections !== undefined
        ? {
            inspectionDataUpdatedAt: new Date(),
            inspectionDataUpdatedBy: user.publicId,
          }
        : {}),
    };
    const updateDocument: Record<string, unknown> = { $set: update };
    if (payloadWithAdvisor.$unset) {
      updateDocument.$unset = payloadWithAdvisor.$unset;
    }
    // A closed work order is frozen; the status filter also covers a work
    // order that is completed or cancelled while this edit is in flight.
    return this.model.findOneAndUpdate(
      {
        workOrderNo,
        isDeleted: false,
        status: { $nin: [...CLOSED_WORK_ORDER_STATUSES] },
      },
      updateDocument,
      {
        new: true,
        session,
      },
    );
  }

  async recordCustomerContact(
    workOrderNo: string,
    user: AuthUser,
    note?: string,
  ) {
    return this.model
      .findOneAndUpdate(
        { workOrderNo, isDeleted: false },
        {
          $push: {
            customerContactLogs: {
              method: 'PHONE',
              contactedAt: new Date(),
              contactedBy: user.publicId,
              ...(note?.trim() ? { note: note.trim() } : {}),
            },
          },
          $set: { updatedBy: user.publicId },
        },
        { new: true },
      )
      .lean();
  }

  /**
   * Writes the new status only while the work order still has the status
   * the caller validated (F-024). Returns null when another request changed
   * it first.
   */
  async updateStatus(
    id: string,
    fromStatus: EWorkOrderStatus,
    status: EWorkOrderStatus,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model.findOneAndUpdate(
      { _id: new Types.ObjectId(id), status: fromStatus, isDeleted: false },
      {
        status,
        updatedBy: user.publicId,
      },
      { new: true, session },
    );
  }

  async markDelivered(
    id: string,
    user: AuthUser,
    pickupAppointmentId?: string,
    session?: ClientSession,
  ) {
    return this.model.findOneAndUpdate(
      {
        _id: id,
        status: EWorkOrderStatus.READY_DELIVERY,
      },
      {
        status: EWorkOrderStatus.COMPLETED,
        deliveredAt: new Date(),
        deliveredBy: user.publicId,
        ...(pickupAppointmentId
          ? { pickupAppointmentId: new Types.ObjectId(pickupAppointmentId) }
          : {}),
        updatedBy: user.publicId,
      },
      { new: true, session },
    );
  }

  async reservePickupAppointment(
    workOrderNo: string,
    pickupAppointmentId: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          workOrderNo,
          isDeleted: false,
          status: EWorkOrderStatus.READY_DELIVERY,
          $or: [
            { pickupAppointmentId: { $exists: false } },
            { pickupAppointmentId: null },
          ],
        },
        {
          $set: {
            pickupAppointmentId: new Types.ObjectId(pickupAppointmentId),
            updatedBy: user.publicId,
          },
        },
        { new: true, session },
      )
      .lean();
  }

  async releasePickupAppointment(
    workOrderNo: string,
    pickupAppointmentId: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          workOrderNo,
          isDeleted: false,
          pickupAppointmentId: new Types.ObjectId(pickupAppointmentId),
        },
        {
          $unset: { pickupAppointmentId: '' },
          $set: { updatedBy: user.publicId },
        },
        { new: true, session },
      )
      .lean();
  }

  async updateCurrentQuotation(
    workOrderId: string,
    quotationId: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model.findByIdAndUpdate(
      workOrderId,
      {
        currentQuotationId: new Types.ObjectId(quotationId),
        updatedBy: user.publicId,
      },
      {
        new: true,
        session,
      },
    );
  }

  async updateInvoice(
    workOrderId: string,
    invoiceId: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model.findByIdAndUpdate(
      workOrderId,
      { invoiceId: new Types.ObjectId(invoiceId), updatedBy: user.publicId },
      { new: true, session },
    );
  }

  /** Looks up by work order number (not ObjectId); only a live order. */
  async softDeleteByWorkOrderNo(
    workOrderNo: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model.findOneAndUpdate(
      { workOrderNo, isDeleted: false },
      { $set: { isDeleted: true, updatedBy: user.publicId } },
      { new: true, session },
    );
  }

  async getLastWorkOrder(prefix: string) {
    return this.model
      .findOne({
        workOrderNo: {
          $regex: `^${prefix}`,
        },
      })
      .sort({
        workOrderNo: -1,
      })
      .lean();
  }

  async findAllWithPaginated(
    pagination: { page: number; limit: number; skip: number },
    query: GetWorkOrdersWithPaginationDto,
    sortBy: SortCriterial,
    assignedWorkOrderNos?: string[],
  ) {
    const { page, limit, skip } = pagination;

    const filter: FilterQuery<WorkOrderEntity> = {
      isDeleted: false,
    };

    if (assignedWorkOrderNos) {
      filter.workOrderNo = { $in: assignedWorkOrderNos };
    }

    if (query.status) {
      filter.status = query.status;
    }

    if (query.date) {
      // The date picker represents a calendar day in the application's
      // Thailand timezone, not a single instant in UTC.
      const startOfDay = new Date(`${query.date}T00:00:00.000+07:00`);
      const startOfNextDay = new Date(startOfDay);
      startOfNextDay.setUTCDate(startOfNextDay.getUTCDate() + 1);

      filter.checkInDate = {
        $gte: startOfDay,
        $lt: startOfNextDay,
      };
    }

    if (query.search?.trim()) {
      const searchRegex = searchRegExp(query.search);
      const matchingVehicles = await this.customersVehicleModel
        .find({
          $or: [
            { licensePlate: searchRegex },
            { province: searchRegex },
            { firstname: searchRegex },
            { lastname: searchRegex },
            { billingName: searchRegex },
            { phoneNumber: searchRegex },
          ],
        })
        .select('_id')
        .lean();

      filter.$or = [
        { workOrderNo: searchRegex },
        { vehicleId: { $in: matchingVehicles.map((vehicle) => vehicle._id) } },
      ];
    }

    const [data, total] = await Promise.all([
      this.model
        .find(filter)
        .populate({
          path: 'vehicleId',
          select:
            '_id customerId licensePlate province vin vehicle firstname lastname phoneNumber billingName taxId billingAddress branchNo',
        })
        .populate({
          path: 'advisorId',
          select: '_id firstname lastname publicId role activeFlag',
        })
        .sort(sortBy ?? { checkInDate: 'desc' })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.model.countDocuments(filter),
    ]);

    return {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      data: data.map((workOrder) => {
        const { vehicleId, ...item } = applyOwnerSnapshot(workOrder);
        return { ...item, vehicle: vehicleId };
      }),
    };
  }

  private mapAdvisorPayload(payload: CreateWorkOrderDto | UpdateWorkOrderDto): {
    $set: Record<string, unknown>;
    $unset?: Record<string, ''>;
  } {
    const { advisor, ...rest } = payload;
    if (advisor === undefined) return { $set: rest };
    if (!advisor) return { $set: rest, $unset: { advisorId: '' } };

    return {
      $set: {
        ...rest,
        advisorId: new Types.ObjectId(advisor),
      },
    };
  }

  async findBillingCandidates() {
    const workOrders = await this.model
      .find({
        isDeleted: false,
        billingExempt: { $ne: true },
        status: {
          $in: [EWorkOrderStatus.COMPLETED, EWorkOrderStatus.READY_DELIVERY],
        },
      })
      .populate({ path: 'vehicleId' })
      .lean();
    return workOrders.map((workOrder) => applyOwnerSnapshot(workOrder));
  }

  async findByVehicleId(vehicleId: string) {
    const normalizedVehicleId = new Types.ObjectId(vehicleId);
    return this.model
      .find({
        // Older work orders may not have the soft-delete flag. Treat missing
        // values as active so completed jobs remain visible on vehicle pages.
        isDeleted: { $ne: true },
        // New work orders store an ObjectId. Keep legacy string/object-shaped
        // relations readable so completed jobs remain visible on vehicle pages.
        $or: [
          { vehicleId: normalizedVehicleId },
          {
            $expr: {
              $eq: [
                {
                  $convert: {
                    input: '$vehicleId',
                    to: 'string',
                    onError: null,
                    onNull: null,
                  },
                },
                vehicleId,
              ],
            },
          },
          {
            $expr: {
              $eq: [
                {
                  $convert: {
                    input: '$vehicleId._id',
                    to: 'string',
                    onError: null,
                    onNull: null,
                  },
                },
                vehicleId,
              ],
            },
          },
        ],
      })
      .populate({
        path: 'advisorId',
        select: 'firstname lastname publicId',
      })
      .sort({ checkInDate: -1 })
      .lean();
  }
}
