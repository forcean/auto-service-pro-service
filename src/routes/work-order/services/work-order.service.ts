import { Inject, Injectable } from '@nestjs/common';
import { WorkOrderRepository } from 'src/repository/work-order/work-order.repository';
import { AuthUser } from 'src/types/user.type';
import {
  CreateWorkOrderDto,
  GetWorkOrdersWithPaginationDto,
  UpdateWorkOrderDto,
} from '../dtos/work-order.dto';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { ClientSession } from 'mongoose';
import { DocumentNoService } from 'src/common/services/document-no.service';
import { EDocumentType } from 'src/common/enums/document-type.enum';
import { EWorkOrderStatus } from '../enums/work-order.enum';
import { SortCriterial } from 'src/common/pipes/parse-sort.pipe';
import { getPagination } from 'src/common/utils/pagination.util';
import { WorkOrderTaskRepository } from 'src/repository/work-order-task/work-order-task.repository';
import { InvoiceRepository } from 'src/repository/invoice/invoice.repository';
import {
  calculateWorkOrderProgress,
  getActiveRequiredExecutionTasks,
} from '../utils/work-order-progress.util';
import { ETaskStatus } from 'src/routes/task/enums/task.enum';
import { CustomersVehicleRepository } from 'src/repository/customers-vehicle/customers-vehicle.repository';
import { ServiceHistoryRepository } from 'src/repository/service-history/service-history.repository';
import { WorkOrderPaymentRepository } from 'src/repository/work-order-payment/work-order-payment.repository';
import { PartIssueRepository } from 'src/repository/part-issue/part-issue.repository';
import { EVehicleStatus } from 'src/routes/vehicles-management/enums/customers-vehicle.enum';
import { UsersRepository } from 'src/repository/users/users.repository';

@Injectable()
export class WorkOrderService {
  constructor(
    @Inject(WorkOrderRepository)
    private readonly workOrderRepository: WorkOrderRepository,
    @Inject(DocumentNoService)
    private readonly documentNoService: DocumentNoService,
    @Inject(WorkOrderTaskRepository)
    private readonly taskRepository: WorkOrderTaskRepository,
    @Inject(InvoiceRepository)
    private readonly invoiceRepository: InvoiceRepository,
    @Inject(CustomersVehicleRepository)
    private readonly customersVehicleRepository: CustomersVehicleRepository,
    @Inject(ServiceHistoryRepository)
    private readonly serviceHistoryRepository: ServiceHistoryRepository,
    @Inject(WorkOrderPaymentRepository)
    private readonly workOrderPaymentRepository: WorkOrderPaymentRepository,
    @Inject(PartIssueRepository)
    private readonly partIssueRepository: PartIssueRepository,
    @Inject(UsersRepository)
    private readonly usersRepository: UsersRepository,
  ) {}

  // insert new work order
  async createWorkOrder(
    payload: CreateWorkOrderDto,
    user: AuthUser,
    session?: ClientSession,
    systemFields?: {
      appointmentId?: string;
      workOrderType?: 'STANDARD' | 'WARRANTY';
      billingExempt?: boolean;
      warrantyClaimId?: string;
      status?: EWorkOrderStatus;
    },
  ) {
    try {
      await this.validateAdvisor(payload.advisor);
      const workOrderNo = await this.documentNoService.generate(
        EDocumentType.WORK_ORDER,
      );

      const workOrder = await this.workOrderRepository.createWorkOrder(
        payload,
        workOrderNo,
        user,
        session,
        systemFields,
      );

      if (!workOrder) {
        throw new BusinessException('5001', 'Failed to create work order');
      }

      await this.syncVehicleStatus(
        workOrder.vehicleId.toString(),
        systemFields?.status ?? EWorkOrderStatus.OPEN,
        user,
        session,
      );

      return workOrder;
    } catch (error) {
      throw error;
    }
  }

  async createWarrantyWorkOrder(
    payload: CreateWorkOrderDto,
    warrantyClaimId: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.createWorkOrder(payload, user, session, {
      workOrderType: 'WARRANTY',
      billingExempt: true,
      warrantyClaimId,
      status: EWorkOrderStatus.WAITING_ASSIGNMENT,
    });
  }

  async getWorkOrderById(id: string) {
    try {
      const workOrder = await this.workOrderRepository.getById(id);

      if (!workOrder) {
        throw new BusinessException('4040', 'Work order not found');
      }

      return this.withProgress(workOrder);
    } catch (error) {
      throw error;
    }
  }

  // call work order with work order number
  async getWorkOrderByNo(workOrderNo: string, session?: ClientSession) {
    try {
      const workOrder = await this.workOrderRepository.getByWorkOrderNo(
        workOrderNo,
        session,
      );

      if (!workOrder) {
        throw new BusinessException('4040', 'Work order not found');
      }

      return this.withProgress(workOrder);
    } catch (error) {
      throw error;
    }
  }

  async getWorkOrderForUser(workOrderNo: string, user: AuthUser) {
    if (user.role === 'MEC') {
      const userId = String(
        (user as AuthUser & { _id?: unknown })._id ?? user.id,
      );
      const assignedWorkOrderNos =
        await this.taskRepository.getAssignedWorkOrderNos(userId);
      if (!assignedWorkOrderNos.includes(workOrderNo)) {
        throw new BusinessException('4040', 'Work order not found');
      }
    }
    return this.getWorkOrderByNo(workOrderNo);
  }

  //  update data for work order
  async updateWorkOrder(
    workOrderNo: string,
    payload: UpdateWorkOrderDto,
    user: AuthUser,
    session?: ClientSession,
  ) {
    try {
      await this.getWorkOrderByNo(workOrderNo);
      await this.validateAdvisor(payload.advisor);
      const workOrder = await this.workOrderRepository.updateWorkOrder(
        workOrderNo,
        payload,
        user,
        session,
      );

      if (!workOrder) {
        throw new BusinessException('5002', 'Failed to update work order');
      }

      return workOrder;
    } catch (error) {
      throw error;
    }
  }

  async recordCustomerContact(
    workOrderNo: string,
    user: AuthUser,
    note?: string,
  ) {
    const workOrder = await this.workOrderRepository.recordCustomerContact(
      workOrderNo,
      user,
      note,
    );
    if (!workOrder) {
      throw new BusinessException('4040', 'Work order not found');
    }
    return this.withProgress(workOrder);
  }

  private async validateAdvisor(advisorId?: string): Promise<void> {
    if (advisorId == null || advisorId === '') return;

    const advisor = await this.usersRepository.getUserById(advisorId);
    const allowedRoles = new Set(['ADM', 'MNG', 'SO']);
    if (
      !advisor ||
      advisor.activeFlag === false ||
      !allowedRoles.has(advisor.role)
    ) {
      throw new BusinessException(
        '4001',
        'Advisor must be an active admin, manager, or service officer',
      );
    }
  }

  async updateStatus(
    workOrderNo: string,
    status: EWorkOrderStatus,
    user: AuthUser,
    session?: ClientSession,
  ) {
    try {
      if (status === EWorkOrderStatus.COMPLETED) {
        throw new BusinessException(
          '4001',
          'Completed work order cannot be updated',
        );
      }
      const foundWorkOrder = await this.getWorkOrderByNo(workOrderNo, session);
      if (
        status === EWorkOrderStatus.QC_APPROVED &&
        user.role !== 'ADM' &&
        user.role !== 'MNG'
      ) {
        throw new BusinessException(
          '4030',
          'Admin or manager approval is required',
        );
      }
      const isResumingAdditionalProblemWork =
        (foundWorkOrder.status === EWorkOrderStatus.HOLD ||
          foundWorkOrder.status ===
            EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL) &&
        (status === EWorkOrderStatus.IN_PROGRESS ||
          status === EWorkOrderStatus.REWORK);
      if (
        isResumingAdditionalProblemWork &&
        (await this.taskRepository.hasPendingAdditionalProblems(
          workOrderNo,
          session,
        ))
      ) {
        throw new BusinessException(
          '4001',
          'Resolve the pending additional problem before resuming this work order',
        );
      }
      if (
        status === EWorkOrderStatus.WAITING_QC &&
        foundWorkOrder.status === EWorkOrderStatus.WAITING_QC
      ) {
        return foundWorkOrder;
      }
      this.validateStatusTransition(foundWorkOrder.status, status);
      if (status === EWorkOrderStatus.WAITING_QC) {
        await this.ensureRequiredTasksSubmittedForQc(workOrderNo);
      } else if (
        status === EWorkOrderStatus.QC_APPROVED ||
        status === EWorkOrderStatus.READY_DELIVERY
      ) {
        await this.ensureRequiredTasksFinished(workOrderNo);
      }
      const workOrder = await this.workOrderRepository.updateStatus(
        foundWorkOrder._id.toString(),
        status,
        user,
        session,
      );

      if (!workOrder) {
        throw new BusinessException(
          '5003',
          'Failed to update work order status',
        );
      }

      await this.syncVehicleStatus(
        this.getVehicleId(foundWorkOrder.vehicleId),
        status,
        user,
        session,
      );

      return workOrder;
    } catch (error) {
      throw error;
    }
  }

  private async ensureRequiredTasksFinished(
    workOrderNo: string,
  ): Promise<void> {
    if (await this.taskRepository.hasPendingAdditionalProblems(workOrderNo)) {
      throw new BusinessException(
        '4001',
        'Resolve all pending additional problems before QC approval or vehicle delivery',
      );
    }
    const tasks = await this.taskRepository.getByWorkOrderNo(workOrderNo);
    const incompleteTasks = getActiveRequiredExecutionTasks(tasks).filter(
      (task) => task.status !== ETaskStatus.FINISHED,
    );
    if (incompleteTasks.length) {
      throw new BusinessException(
        '4001',
        'All required active work order tasks must be finished before QC approval or vehicle delivery',
      );
    }
  }

  private async ensureRequiredTasksSubmittedForQc(
    workOrderNo: string,
  ): Promise<void> {
    if (await this.taskRepository.hasPendingAdditionalProblems(workOrderNo)) {
      throw new BusinessException(
        '4001',
        'Resolve all pending additional problems before submitting the work order for QC',
      );
    }
    const tasks = await this.taskRepository.getByWorkOrderNo(workOrderNo);
    const notSubmitted = getActiveRequiredExecutionTasks(tasks).filter(
      (task) =>
        task.status !== ETaskStatus.QUALITY_CHECK &&
        task.status !== ETaskStatus.FINISHED,
    );
    if (notSubmitted.length) {
      throw new BusinessException(
        '4001',
        'All required active work order tasks must be submitted for QC first',
      );
    }
  }

  async deleteWorkOrder(workOrderNo: string, user: AuthUser) {
    try {
      await this.getWorkOrderByNo(workOrderNo);
      const workOrder = await this.workOrderRepository.softDelete(
        workOrderNo,
        user,
      );

      if (!workOrder) {
        throw new BusinessException('5004', 'Failed to delete work order');
      }

      return {
        success: true,
      };
    } catch (error) {
      throw error;
    }
  }

  async getWorkOrdersWithPagination(
    query: GetWorkOrdersWithPaginationDto,
    sortBy: SortCriterial,
    user?: AuthUser,
  ) {
    try {
      const { page, limit, skip } = getPagination(query);

      const assignedWorkOrderNos =
        user?.role === 'MEC'
          ? await this.taskRepository.getAssignedWorkOrderNos(
              String((user as AuthUser & { _id?: unknown })._id ?? user.id),
            )
          : undefined;

      const result = await this.workOrderRepository.findAllWithPaginated(
        { page, limit, skip },
        query,
        sortBy,
        assignedWorkOrderNos,
      );

      const data = await Promise.all(
        result.data.map((workOrder) => this.withProgress(workOrder)),
      );
      return { ...result, data };
    } catch (error) {
      console.error(
        `Error getting customer vehicle: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }
  }

  private async withProgress<T extends { workOrderNo: string }>(workOrder: T) {
    const tasks = await this.taskRepository.getByWorkOrderNo(
      workOrder.workOrderNo,
    );
    const taskProgress = calculateWorkOrderProgress(tasks);

    return {
      ...workOrder,
      progress: taskProgress.progress,
      taskSummary: {
        totalTasks: taskProgress.totalTasks,
        completedTasks: taskProgress.completedTasks,
        cancelledTasks: taskProgress.cancelledTasks,
      },
    };
  }

  private validateStatusTransition(
    currentStatus: EWorkOrderStatus,
    nextStatus: EWorkOrderStatus,
  ) {
    const allowedTransitions: Record<EWorkOrderStatus, EWorkOrderStatus[]> = {
      [EWorkOrderStatus.OPEN]: [
        EWorkOrderStatus.INSPECTING,
        EWorkOrderStatus.WAITING_QUOTATION,
        EWorkOrderStatus.WAITING_APPROVAL,
        EWorkOrderStatus.CANCELLED,
      ],
      [EWorkOrderStatus.INSPECTING]: [
        EWorkOrderStatus.WAITING_QUOTATION,
        EWorkOrderStatus.CANCELLED,
      ],
      [EWorkOrderStatus.WAITING_QUOTATION]: [
        EWorkOrderStatus.WAITING_APPROVAL,
        EWorkOrderStatus.CANCELLED,
      ],
      [EWorkOrderStatus.WAITING_APPROVAL]: [
        EWorkOrderStatus.WAITING_ASSIGNMENT,
        EWorkOrderStatus.IN_PROGRESS,
        EWorkOrderStatus.CANCELLED,
      ],
      [EWorkOrderStatus.WAITING_ASSIGNMENT]: [
        EWorkOrderStatus.IN_PROGRESS,
        EWorkOrderStatus.CANCELLED,
      ],
      [EWorkOrderStatus.IN_PROGRESS]: [
        EWorkOrderStatus.WAITING_QC,
        EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL,
        EWorkOrderStatus.HOLD,
        EWorkOrderStatus.CANCELLED,
      ],
      [EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL]: [
        EWorkOrderStatus.IN_PROGRESS,
        EWorkOrderStatus.REWORK,
        EWorkOrderStatus.HOLD,
        EWorkOrderStatus.CANCELLED,
      ],
      [EWorkOrderStatus.WAITING_QC]: [
        EWorkOrderStatus.QC_APPROVED,
        EWorkOrderStatus.REWORK,
        EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL,
      ],
      [EWorkOrderStatus.REWORK]: [
        EWorkOrderStatus.IN_PROGRESS,
        EWorkOrderStatus.HOLD,
        EWorkOrderStatus.CANCELLED,
      ],
      [EWorkOrderStatus.QC_APPROVED]: [EWorkOrderStatus.READY_DELIVERY],
      [EWorkOrderStatus.READY_DELIVERY]: [],
      [EWorkOrderStatus.COMPLETED]: [],
      [EWorkOrderStatus.CANCELLED]: [],
      [EWorkOrderStatus.HOLD]: [
        EWorkOrderStatus.IN_PROGRESS,
        EWorkOrderStatus.REWORK,
        EWorkOrderStatus.CANCELLED,
      ],
    };

    const allowedStatuses = allowedTransitions[currentStatus];

    if (!allowedStatuses.includes(nextStatus)) {
      throw new BusinessException(
        '4004',
        `Cannot change work order status from ${currentStatus} to ${nextStatus}`,
      );
    }
  }

  async assignQuotation(
    workOrderNo: string,
    quotationId: string,
    user: AuthUser,
  ) {
    try {
      const workOrder = await this.getWorkOrderByNo(workOrderNo);
      if (!workOrder) {
        throw new BusinessException('4040', 'not found');
      }

      if (workOrder.status === EWorkOrderStatus.COMPLETED) {
        throw new BusinessException('4001', 'Work order already completed');
      }

      return this.workOrderRepository.updateCurrentQuotation(
        workOrder._id.toString(),
        quotationId,
        user,
      );
    } catch (error) {
      throw error;
    }
  }

  async updateCurrentQuotation(
    workOrderId: string,
    quotationId: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    try {
      await this.getWorkOrderById(workOrderId);

      const workOrder = await this.workOrderRepository.updateCurrentQuotation(
        workOrderId,
        quotationId,
        user,
        session,
      );

      if (!workOrder) {
        throw new BusinessException(
          '5005',
          'Failed to update current quotation',
        );
      }

      await this.syncVehicleStatus(
        this.getVehicleId(workOrder.vehicleId),
        EWorkOrderStatus.WAITING_APPROVAL,
        user,
        session,
      );

      return workOrder;
    } catch (error) {
      throw error;
    }
  }

  async updateInvoice(
    workOrderId: string,
    invoiceId: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    try {
      const workOrder = await this.workOrderRepository.updateInvoice(
        workOrderId,
        invoiceId,
        user,
        session,
      );

      if (!workOrder) {
        throw new BusinessException(
          '5006',
          'Failed to update work order invoice',
        );
      }

      return workOrder;
    } catch (error) {
      throw error;
    }
  }

  async closeWorkOrder(
    _workOrderNo: string,
    _user: AuthUser,
    _session?: ClientSession,
  ) {
    throw new BusinessException(
      '4001',
      'Work orders must be closed through a vehicle-pickup appointment',
    );
  }

  async reservePickupAppointment(
    workOrderNo: string,
    pickupAppointmentId: string,
    user: AuthUser,
    session?: ClientSession,
  ): Promise<boolean> {
    const reserved = await this.workOrderRepository.reservePickupAppointment(
      workOrderNo,
      pickupAppointmentId,
      user,
      session,
    );
    return Boolean(reserved);
  }

  async releasePickupAppointment(
    workOrderNo: string,
    pickupAppointmentId: string,
    user: AuthUser,
    session?: ClientSession,
  ): Promise<void> {
    await this.workOrderRepository.releasePickupAppointment(
      workOrderNo,
      pickupAppointmentId,
      user,
      session,
    );
  }

  async deliverWorkOrder(
    workOrderNo: string,
    user: AuthUser,
    pickupAppointmentId: string,
    session?: ClientSession,
  ) {
    try {
      if (!pickupAppointmentId?.trim()) {
        throw new BusinessException(
          '4001',
          'A vehicle-pickup appointment is required to close a work order',
        );
      }
      const workOrder = await this.getWorkOrderByNo(workOrderNo, session);
      if (!workOrder) {
        throw new BusinessException('4040', 'not found');
      }
      if (workOrder.status === EWorkOrderStatus.COMPLETED) {
        const linkedPickupId = this.getVehicleId(
          (workOrder as { pickupAppointmentId?: unknown }).pickupAppointmentId,
        );
        if (pickupAppointmentId && linkedPickupId === pickupAppointmentId) {
          await this.ensureServiceHistory(workOrder, user, session);
          return workOrder;
        }
        throw new BusinessException('4002', 'Work order already completed');
      }

      if (workOrder.status !== EWorkOrderStatus.READY_DELIVERY) {
        throw new BusinessException(
          '4008',
          'Work order must be ready for delivery before closing',
        );
      }

      const reservedPickupId = (workOrder as { pickupAppointmentId?: unknown })
        .pickupAppointmentId;
      if (reservedPickupId) {
        const reservedPickup = this.getVehicleId(reservedPickupId);
        if (reservedPickup !== pickupAppointmentId) {
          throw new BusinessException(
            '4090',
            'A different vehicle-pickup appointment is linked to this work order',
          );
        }
      }

      await this.ensureRequiredTasksFinished(workOrderNo);

      const partIssues =
        await this.partIssueRepository.getPartIssueByWorkOrderNo(
          workOrder.workOrderNo,
          session,
        );
      if (
        partIssues.some(
          (issue) => issue.status !== 'ISSUED' && issue.status !== 'CANCELLED',
        )
      ) {
        throw new BusinessException(
          '4009',
          'All part issue requests must be issued or cancelled before vehicle delivery',
        );
      }

      const invoice =
        (await this.invoiceRepository.findByWorkOrderId(
          workOrder._id.toString(),
          session,
        )) ??
        (await this.invoiceRepository.findByWorkOrderNo(
          workOrder.workOrderNo,
          session,
        ));
      if (!workOrder.billingExempt && (!invoice || invoice.status !== 'PAID')) {
        throw new BusinessException(
          '4009',
          'Paid invoice is required before closing work order',
        );
      }

      const prepayments =
        await this.workOrderPaymentRepository.findByWorkOrderNo(
          workOrder.workOrderNo,
          session,
        );
      const dispositionDue = prepayments.some(
        (payment: any) =>
          Number(payment.amount ?? 0) -
            Number(payment.allocatedAmount ?? 0) -
            Number(payment.refundedAmount ?? 0) -
            Number(payment.creditedAmount ?? 0) >
          0.005,
      );
      if (dispositionDue) {
        throw new BusinessException(
          '4009',
          'All excess work order prepayments must be refunded or carried forward as customer credit before vehicle delivery',
        );
      }

      const result = await this.workOrderRepository.markDelivered(
        workOrder._id.toString(),
        user,
        pickupAppointmentId,
        session,
      );

      if (!result) {
        throw new BusinessException('5003', 'Failed to close work order');
      }

      await this.syncVehicleStatus(
        this.getVehicleId(workOrder.vehicleId),
        EWorkOrderStatus.COMPLETED,
        user,
        session,
      );

      await this.ensureServiceHistory(workOrder, user, session);

      return result;
    } catch (error) {
      throw error;
    }
  }

  private async ensureServiceHistory(
    workOrder: any,
    user: AuthUser,
    session?: ClientSession,
  ) {
    const existing = await this.serviceHistoryRepository.findByWorkOrder(
      workOrder._id.toString(),
      session,
    );
    if (existing) return existing;

    const invoice =
      (await this.invoiceRepository.findByWorkOrderId(
        workOrder._id.toString(),
        session,
      )) ??
      (await this.invoiceRepository.findByWorkOrderNo(
        workOrder.workOrderNo,
        session,
      ));
    const partIssues = await this.partIssueRepository.getPartIssueByWorkOrderNo(
      workOrder.workOrderNo,
      session,
    );
    const finishedTasks =
      await this.taskRepository.getServiceHistoryTasksByWorkOrderNos(
        [workOrder.workOrderNo],
        session,
      );
    const mechanicNames = [
      ...new Set(
        finishedTasks.flatMap((task) =>
          (task.mechanics ?? [])
            .map((mechanic) => mechanic.mechanicName?.trim())
            .filter((name): name is string => Boolean(name)),
        ),
      ),
    ];
    const historyItems = invoice?.items?.map((item: any) => ({
      description: item.description,
      quantity: item.quantity,
      amount: item.totalAmount,
    })) ?? [
      ...finishedTasks
        .filter((task) => task.title?.trim())
        .map((task) => ({
          description: task.title.trim(),
          quantity: 1,
          amount: 0,
        })),
      ...partIssues.flatMap((issue) =>
        issue.items
          .filter((item) => Number(item.issuedQty ?? 0) > 0)
          .map((item) => ({
            description: item.productName,
            quantity: item.issuedQty,
            amount: 0,
          })),
      ),
    ];
    return this.serviceHistoryRepository.create(
      {
        workOrderId: workOrder._id,
        vehicleId: this.getVehicleId(workOrder.vehicleId),
        ...(invoice ? { invoiceId: invoice._id } : {}),
        workOrderNo: workOrder.workOrderNo,
        mileage: workOrder.mileage,
        items: historyItems,
        mechanicNames,
        totalAmount: invoice?.grandTotal ?? 0,
      },
      user,
      session,
    );
  }

  async cancelWorkOrder(workOrderNo: string, user: AuthUser) {
    try {
      const workOrder = await this.getWorkOrderByNo(workOrderNo);
      if (!workOrder) {
        throw new BusinessException('4040', 'not found');
      }
      if (workOrder.status === EWorkOrderStatus.COMPLETED) {
        throw new BusinessException(
          '4003',
          'Completed work order cannot be cancelled',
        );
      }

      const result = await this.workOrderRepository.updateStatus(
        workOrder._id.toString(),
        EWorkOrderStatus.CANCELLED,
        user,
      );

      if (!result) {
        throw new BusinessException('5003', 'Failed to cancel work order');
      }

      await this.syncVehicleStatus(
        this.getVehicleId(workOrder.vehicleId),
        EWorkOrderStatus.CANCELLED,
        user,
      );

      return result;
    } catch (error) {
      throw error;
    }
  }

  private async syncVehicleStatus(
    vehicleId: string,
    workOrderStatus: EWorkOrderStatus,
    user: AuthUser,
    session?: ClientSession,
  ): Promise<void> {
    const vehicleStatus = this.getVehicleStatus(workOrderStatus);
    const updatedVehicle =
      await this.customersVehicleRepository.updateStatusById(
        vehicleId,
        vehicleStatus,
        user.publicId,
        session,
      );

    if (!updatedVehicle) {
      throw new BusinessException(
        '5007',
        'Failed to synchronize vehicle status',
      );
    }
  }

  private getVehicleStatus(workOrderStatus: EWorkOrderStatus): EVehicleStatus {
    switch (workOrderStatus) {
      case EWorkOrderStatus.OPEN:
      case EWorkOrderStatus.INSPECTING:
        return EVehicleStatus.INSPECTING;
      case EWorkOrderStatus.WAITING_QUOTATION:
      case EWorkOrderStatus.WAITING_APPROVAL:
      case EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL:
        return EVehicleStatus.WAITING_APPROVAL;
      case EWorkOrderStatus.WAITING_ASSIGNMENT:
      case EWorkOrderStatus.HOLD:
        return EVehicleStatus.PENDING;
      case EWorkOrderStatus.IN_PROGRESS:
      case EWorkOrderStatus.REWORK:
        return EVehicleStatus.REPAIRING;
      case EWorkOrderStatus.WAITING_QC:
        return EVehicleStatus.QUALITY_CHECK;
      case EWorkOrderStatus.QC_APPROVED:
      case EWorkOrderStatus.READY_DELIVERY:
        return EVehicleStatus.READY_FOR_PICKUP;
      case EWorkOrderStatus.COMPLETED:
        return EVehicleStatus.COMPLETED;
      case EWorkOrderStatus.CANCELLED:
        return EVehicleStatus.CANCELLED;
      default:
        return EVehicleStatus.PENDING;
    }
  }

  private getVehicleId(vehicle: unknown): string {
    if (typeof vehicle === 'string') {
      return vehicle;
    }

    if (vehicle && typeof vehicle === 'object' && '_id' in vehicle) {
      return String((vehicle as { _id: unknown })._id);
    }

    return String(vehicle);
  }
}
