import { Inject, Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession, Connection, Types } from 'mongoose';

import { BusinessException } from 'src/common/exceptions/business.exception';
import { CounterRepository } from 'src/repository/counters/counter.repository';
import {
  AppointmentEntity,
  AppointmentStatus,
  AppointmentType,
} from 'src/repository/appointment/appointment.schema';
import { AppointmentRepository } from 'src/repository/appointment/appointment.repository';
import { AuthUser } from 'src/types/user.type';
import { WorkOrderService } from '../../work-order/services/work-order.service';
import { CreateWorkOrderDto } from '../../work-order/dtos/work-order.dto';
import {
  CreateAppointmentDto,
  GetAppointmentsDto,
  UpdateAppointmentDto,
} from '../dtos/appointment.dto';

@Injectable()
export class AppointmentService {
  constructor(
    @Inject(AppointmentRepository)
    private readonly appointmentRepository: AppointmentRepository,
    @Inject(CounterRepository)
    private readonly counterRepository: CounterRepository,
    @Inject(WorkOrderService)
    private readonly workOrderService: WorkOrderService,
    @InjectConnection('autoservice')
    private readonly connection: Connection,
  ) {}

  async getAppointmentById(appointmentId: string) {
    return this.toResponse(await this.getById(appointmentId));
  }

  async getAppointments(query: GetAppointmentsDto) {
    if (query.from >= query.to) {
      throw new BusinessException('4001', 'The appointment range is invalid');
    }

    const appointments = await this.appointmentRepository.findInRange(
      query.from,
      query.to,
    );
    return appointments.map((appointment) => this.toResponse(appointment));
  }

  async create(dto: CreateAppointmentDto, user: AuthUser) {
    const payload = this.toCreatePayload(dto);
    if (payload.appointmentType !== 'VEHICLE_PICKUP') {
      const appointment = await this.appointmentRepository.create(
        payload,
        user,
      );
      return this.toResponse(appointment);
    }

    const session = await this.connection.startSession();
    try {
      let appointment: { _id: unknown } | undefined;
      await session.withTransaction(async () => {
        await this.ensureWorkOrderMatchesVehicle(
          payload.workOrderNo,
          payload.vehicleId,
          payload.licensePlate,
          payload.province,
          session,
        );
        await this.ensureWorkOrderReadyForPickup(payload.workOrderNo, session);
        const existingPickup =
          await this.appointmentRepository.findBookedPickupByWorkOrderNo(
            payload.workOrderNo!,
            session,
          );
        if (existingPickup) {
          throw new BusinessException(
            '4090',
            'A vehicle-pickup appointment is already scheduled for this work order',
          );
        }
        const created = await this.appointmentRepository.create(
          payload,
          user,
          session,
        );
        const reserved = await this.workOrderService.reservePickupAppointment(
          payload.workOrderNo!,
          String(created._id),
          user,
          session,
        );
        if (!reserved) {
          throw new BusinessException(
            '4090',
            'A vehicle-pickup appointment is already scheduled for this work order',
          );
        }
        appointment = created;
      });

      if (!appointment)
        throw new BusinessException(
          '5003',
          'Failed to create pickup appointment',
        );
      return this.toResponse(appointment);
    } finally {
      await session.endSession();
    }
  }

  async update(id: string, dto: UpdateAppointmentDto, user: AuthUser) {
    const existing = await this.getById(id);
    const appointmentType =
      dto.appointmentType ?? existing.appointmentType ?? 'VEHICLE_DROPOFF';
    if (
      existing.appointmentType === 'VEHICLE_PICKUP' &&
      existing.workOrderNo &&
      dto.appointmentType !== undefined &&
      dto.appointmentType !== 'VEHICLE_PICKUP'
    ) {
      throw new BusinessException(
        '4001',
        'A pickup appointment linked to a work order cannot change type',
      );
    }
    if (
      appointmentType === 'VEHICLE_PICKUP' &&
      dto.status === 'COMPLETED' &&
      existing.status !== 'COMPLETED'
    ) {
      throw new BusinessException(
        '4001',
        'Use the pickup completion endpoint to complete a vehicle-pickup appointment',
      );
    }
    if (
      existing.appointmentType === 'VEHICLE_PICKUP' &&
      existing.workOrderNo &&
      ((dto.workOrderNo !== undefined &&
        dto.workOrderNo.trim() !== existing.workOrderNo) ||
        (dto.licensePlate !== undefined &&
          dto.licensePlate.trim() !== existing.licensePlate))
    ) {
      throw new BusinessException(
        '4001',
        'A pickup appointment linked to a work order cannot change its work order or vehicle',
      );
    }
    if (
      existing.appointmentType === 'VEHICLE_PICKUP' &&
      existing.status === 'COMPLETED' &&
      dto.status !== undefined &&
      dto.status !== 'COMPLETED'
    ) {
      throw new BusinessException(
        '4001',
        'A completed pickup appointment cannot change status',
      );
    }
    if (dto.status === 'CHECKED_IN' && existing.status !== 'CHECKED_IN') {
      throw new BusinessException(
        '4001',
        'Use the check-in endpoint to assign a queue number',
      );
    }
    if (
      existing.status === 'CHECKED_IN' &&
      dto.appointmentType !== undefined &&
      dto.appointmentType !== 'VEHICLE_DROPOFF'
    ) {
      throw new BusinessException(
        '4001',
        'A checked-in queue must remain a vehicle drop-off',
      );
    }
    if (appointmentType === 'VEHICLE_PICKUP') {
      await this.ensureWorkOrderMatchesVehicle(
        dto.workOrderNo ?? existing.workOrderNo,
        dto.vehicleId ??
          (existing.vehicleId ? String(existing.vehicleId) : undefined),
        dto.licensePlate ?? existing.licensePlate,
        dto.province ?? existing.province,
      );
    }

    const payload = this.toPayload(dto);
    const status = dto.status as AppointmentStatus | undefined;
    const notificationChanged =
      dto.notificationStatus !== undefined &&
      dto.notificationStatus !== existing.notificationStatus;

    const updatePayload = {
      ...payload,
      ...(status ? { status } : {}),
      ...(notificationChanged && dto.notificationStatus !== 'NOT_NOTIFIED'
        ? { notifiedAt: new Date(), notifiedBy: user.publicId }
        : {}),
    };
    const workOrderNo = (dto.workOrderNo ?? existing.workOrderNo)?.trim();
    const isLinkedPickup =
      appointmentType === 'VEHICLE_PICKUP' && Boolean(workOrderNo);
    const shouldReservePickup =
      isLinkedPickup &&
      (status ?? existing.status) === 'BOOKED' &&
      (existing.status !== 'BOOKED' ||
        existing.appointmentType !== 'VEHICLE_PICKUP');
    const shouldReleasePickup =
      isLinkedPickup &&
      existing.status === 'BOOKED' &&
      (status === 'CANCELLED' || status === 'NO_SHOW');

    let updated: Awaited<ReturnType<AppointmentRepository['update']>> = null;
    if (!shouldReservePickup && !shouldReleasePickup) {
      updated = await this.appointmentRepository.update(
        id,
        updatePayload,
        user,
      );
    } else {
      const session = await this.connection.startSession();
      try {
        await session.withTransaction(async () => {
          if (shouldReservePickup) {
            await this.ensureWorkOrderReadyForPickup(workOrderNo, session);
            const reserved =
              await this.workOrderService.reservePickupAppointment(
                workOrderNo!,
                id,
                user,
                session,
              );
            if (!reserved) {
              throw new BusinessException(
                '4090',
                'A vehicle-pickup appointment is already scheduled for this work order',
              );
            }
          }
          updated = await this.appointmentRepository.update(
            id,
            updatePayload,
            user,
            session,
          );
          if (!updated)
            throw new BusinessException('5003', 'Failed to update appointment');
          if (shouldReleasePickup) {
            await this.workOrderService.releasePickupAppointment(
              workOrderNo!,
              id,
              user,
              session,
            );
          }
        });
      } finally {
        await session.endSession();
      }
    }

    if (!updated) {
      throw new BusinessException('5003', 'Failed to update appointment');
    }
    return this.toResponse(updated);
  }

  async checkIn(id: string, user: AuthUser) {
    const existing = await this.getById(id);
    if (existing.status === 'CHECKED_IN') {
      return this.toResponse(existing);
    }
    // Appointments made before types were introduced used the drop-off flow.
    if ((existing.appointmentType ?? 'VEHICLE_DROPOFF') !== 'VEHICLE_DROPOFF') {
      throw new BusinessException(
        '4001',
        'Only vehicle drop-off appointments can be checked in',
      );
    }
    if (['CANCELLED', 'COMPLETED', 'NO_SHOW'].includes(existing.status)) {
      throw new BusinessException(
        '4001',
        'This appointment cannot be checked in',
      );
    }

    const queueDate = this.getBangkokDay(new Date());
    const queueNumber = await this.counterRepository.getNextSequence(
      `APPOINTMENT_QUEUE_${queueDate}`,
    );
    const updated = await this.appointmentRepository.checkIn(
      id,
      queueDate,
      queueNumber,
      user,
    );

    if (!updated) {
      throw new BusinessException(
        '4090',
        'The appointment status changed. Please refresh and try again',
      );
    }
    return this.toResponse(updated);
  }

  async createWorkOrder(
    appointmentId: string,
    payload: CreateWorkOrderDto,
    user: AuthUser,
  ) {
    const session = await this.connection.startSession();
    try {
      let result: { appointment: any; workOrder: any } | undefined;
      await session.withTransaction(async () => {
        const appointment = await this.getById(appointmentId, session);
        if (
          (appointment.appointmentType ?? 'VEHICLE_DROPOFF') !==
          'VEHICLE_DROPOFF'
        ) {
          throw new BusinessException(
            '4001',
            'Only vehicle drop-off appointments can create a work order',
          );
        }
        if (appointment.status !== 'CHECKED_IN') {
          throw new BusinessException(
            '4001',
            'The appointment must be checked in before creating a work order',
          );
        }
        if (appointment.workOrderId || appointment.workOrderNo) {
          throw new BusinessException(
            '4090',
            'This appointment is already linked to a work order',
          );
        }

        const workOrder = await this.workOrderService.createWorkOrder(
          payload,
          user,
          session,
          { appointmentId },
        );
        if (appointment.vehicleId || appointment.licensePlate?.trim()) {
          await this.ensureWorkOrderMatchesVehicle(
            workOrder.workOrderNo,
            appointment.vehicleId ? String(appointment.vehicleId) : undefined,
            appointment.licensePlate,
            appointment.province,
            session,
          );
        }
        const linked = await this.appointmentRepository.linkWorkOrder(
          appointmentId,
          workOrder,
          payload.vehicleId,
          user,
          session,
        );
        if (!linked) {
          throw new BusinessException(
            '4090',
            'The appointment changed while its work order was being created',
          );
        }
        result = { appointment: this.toResponse(linked), workOrder };
      });
      if (!result) {
        throw new BusinessException(
          '5003',
          'Failed to create and link a work order',
        );
      }
      return result;
    } finally {
      await session.endSession();
    }
  }

  async completePickup(id: string, user: AuthUser) {
    const session = await this.connection.startSession();
    try {
      let result: any;
      await session.withTransaction(async () => {
        const appointment = await this.getById(id, session);
        if (appointment.appointmentType !== 'VEHICLE_PICKUP') {
          throw new BusinessException(
            '4001',
            'Only vehicle-pickup appointments can complete a delivery',
          );
        }
        if (
          appointment.status !== 'BOOKED' &&
          appointment.status !== 'COMPLETED'
        ) {
          throw new BusinessException(
            '4001',
            'Only a booked pickup appointment can complete a delivery',
          );
        }
        if (appointment.status === 'COMPLETED') {
          const workOrder = await this.workOrderService.getWorkOrderByNo(
            appointment.workOrderNo!,
            session,
          );
          const linkedPickup = workOrder.pickupAppointmentId as unknown;
          const linkedPickupId =
            linkedPickup &&
            typeof linkedPickup === 'object' &&
            '_id' in linkedPickup
              ? String((linkedPickup as Record<string, unknown>)['_id'])
              : String(linkedPickup ?? '');
          if (workOrder.status !== 'COMPLETED' || linkedPickupId !== id) {
            throw new BusinessException(
              '4090',
              'The pickup appointment is completed but its work order is not linked to this delivery',
            );
          }
          await this.workOrderService.deliverWorkOrder(
            appointment.workOrderNo!,
            user,
            id,
            session,
          );
          result = appointment;
          return;
        }

        await this.ensureWorkOrderMatchesVehicle(
          appointment.workOrderNo,
          appointment.vehicleId ? String(appointment.vehicleId) : undefined,
          appointment.licensePlate,
          appointment.province,
          session,
        );

        await this.workOrderService.deliverWorkOrder(
          appointment.workOrderNo!,
          user,
          id,
          session,
        );

        const completed = await this.appointmentRepository.completePickup(
          id,
          appointment.workOrderNo!,
          user,
          session,
        );
        if (!completed) {
          throw new BusinessException(
            '4090',
            'The pickup appointment changed. Please refresh and try again',
          );
        }
        result = completed;
      });
      if (!result) {
        throw new BusinessException(
          '5003',
          'Failed to complete vehicle pickup',
        );
      }
      return this.toResponse(result);
    } finally {
      await session.endSession();
    }
  }

  private async ensureWorkOrderMatchesVehicle(
    workOrderNo: string | undefined,
    vehicleId: string | undefined,
    licensePlate: string | undefined,
    province: string | undefined,
    session?: ClientSession,
  ): Promise<void> {
    const normalizedWorkOrderNo = workOrderNo?.trim();
    if (!normalizedWorkOrderNo || (!vehicleId && !licensePlate?.trim())) {
      throw new BusinessException(
        '4001',
        'A pickup appointment requires a work order number and vehicle identifier',
      );
    }

    const workOrder = await this.workOrderService.getWorkOrderByNo(
      normalizedWorkOrderNo,
      session,
    );
    if (workOrder.status === 'COMPLETED' || workOrder.status === 'CANCELLED') {
      throw new BusinessException(
        '4001',
        'A completed or cancelled work order cannot be scheduled for vehicle pickup',
      );
    }
    const rawVehicle = workOrder.vehicleId as unknown;
    const vehicle =
      rawVehicle && typeof rawVehicle === 'object' && '_id' in rawVehicle
        ? (rawVehicle as Record<string, unknown>)
        : undefined;
    const actualVehicleId = vehicle
      ? String(vehicle['_id'])
      : String(rawVehicle ?? '');
    if (vehicleId && actualVehicleId !== vehicleId) {
      throw new BusinessException(
        '4001',
        'The selected work order belongs to a different vehicle',
      );
    }

    const actualLicensePlate =
      typeof vehicle?.['licensePlate'] === 'string'
        ? vehicle['licensePlate']
        : '';
    if (
      licensePlate &&
      this.normalizeVehicleValue(licensePlate) !==
        this.normalizeVehicleValue(actualLicensePlate)
    ) {
      throw new BusinessException(
        '4001',
        'The work order does not match the pickup appointment vehicle',
      );
    }

    const actualProvince =
      typeof vehicle?.['province'] === 'string' ? vehicle['province'] : '';
    if (
      province &&
      this.normalizeProvince(province) !==
        this.normalizeProvince(actualProvince)
    ) {
      throw new BusinessException(
        '4001',
        'The work order does not match the pickup appointment province',
      );
    }
  }

  private async ensureWorkOrderReadyForPickup(
    workOrderNo: string | undefined,
    session?: ClientSession,
  ): Promise<void> {
    const normalizedWorkOrderNo = workOrderNo?.trim();
    if (!normalizedWorkOrderNo) {
      throw new BusinessException(
        '4001',
        'A pickup appointment requires a work order number',
      );
    }
    const workOrder = await this.workOrderService.getWorkOrderByNo(
      normalizedWorkOrderNo,
      session,
    );
    if (workOrder.status !== 'READY_DELIVERY') {
      throw new BusinessException(
        '4001',
        'A vehicle-pickup appointment can only be scheduled for a work order that is ready for delivery',
      );
    }
  }

  private normalizeVehicleValue(value: string): string {
    return value
      .trim()
      .replace(/[\s-]+/g, '')
      .toUpperCase();
  }

  private normalizeProvince(value: string): string {
    return value.trim().toUpperCase();
  }

  private async getById(id: string, session?: ClientSession) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BusinessException('4040', 'Appointment not found');
    }
    const appointment = await this.appointmentRepository.findById(id, session);
    if (!appointment) {
      throw new BusinessException('4040', 'Appointment not found');
    }
    return appointment;
  }

  private toPayload(dto: CreateAppointmentDto | UpdateAppointmentDto) {
    return {
      ...(dto.customerName !== undefined
        ? { customerName: dto.customerName.trim() }
        : {}),
      ...(dto.phoneNumber !== undefined
        ? { phoneNumber: dto.phoneNumber.trim() }
        : {}),
      ...(dto.licensePlate !== undefined
        ? { licensePlate: dto.licensePlate.trim() || undefined }
        : {}),
      ...(dto.vehicleId !== undefined ? { vehicleId: dto.vehicleId } : {}),
      ...(dto.workOrderNo !== undefined
        ? { workOrderNo: dto.workOrderNo.trim() || undefined }
        : {}),
      ...(dto.province !== undefined
        ? { province: dto.province.trim().toUpperCase() || undefined }
        : {}),
      ...(dto.serviceType !== undefined
        ? { serviceType: dto.serviceType.trim() }
        : {}),
      ...(dto.appointmentType !== undefined
        ? { appointmentType: dto.appointmentType as AppointmentType }
        : {}),
      ...(dto.appointmentAt !== undefined
        ? { appointmentAt: dto.appointmentAt }
        : {}),
      ...(dto.durationMinutes !== undefined
        ? { durationMinutes: dto.durationMinutes }
        : {}),
      ...(dto.notificationStatus !== undefined
        ? { notificationStatus: dto.notificationStatus }
        : {}),
      ...(dto.note !== undefined ? { note: dto.note.trim() || undefined } : {}),
    };
  }

  private toCreatePayload(dto: CreateAppointmentDto) {
    return {
      customerName: dto.customerName.trim(),
      phoneNumber: dto.phoneNumber.trim(),
      licensePlate: dto.licensePlate?.trim() || undefined,
      vehicleId: dto.vehicleId,
      workOrderNo: dto.workOrderNo?.trim() || undefined,
      province: dto.province?.trim().toUpperCase() || undefined,
      serviceType: dto.serviceType.trim(),
      appointmentType: dto.appointmentType ?? 'VEHICLE_DROPOFF',
      appointmentAt: dto.appointmentAt,
      durationMinutes: dto.durationMinutes ?? 30,
      notificationStatus: dto.notificationStatus ?? 'NOT_NOTIFIED',
      note: dto.note?.trim() || undefined,
    };
  }

  private toResponse(appointment: any) {
    const { _id, appointmentType, ...data } =
      appointment as AppointmentEntity & { _id: unknown };
    return {
      ...data,
      // Existing appointments were all vehicle drop-off appointments before
      // the calendar supported multiple kinds of dates.
      appointmentType: appointmentType ?? 'VEHICLE_DROPOFF',
      id: String(_id),
    };
  }

  private getBangkokDay(value: Date): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(value);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((item) => item.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  }
}
