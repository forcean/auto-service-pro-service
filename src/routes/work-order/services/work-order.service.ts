import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { WorkOrderRepository } from 'src/repository/work-order/work-order.repository';
import { AuthUser } from 'src/types/user.type';
import {
  CreateWorkOrderDto,
  GetWorkOrdersWithPaginationDto,
  UpdateWorkOrderDto,
} from '../dtos/work-order.dto';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { ClientSession, Connection } from 'mongoose';
import { DocumentNoService } from 'src/common/services/document-no.service';
import { EDocumentType } from 'src/common/enums/document-type.enum';
import {
  CLOSED_WORK_ORDER_STATUSES,
  EWorkOrderStatus,
} from '../enums/work-order.enum';
import { isDuplicateKeyError } from 'src/common/utils/mongo-error.util';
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
import { QuotationRepository } from 'src/repository/quotation/quotation.repository';
import { StockManagementService } from 'src/routes/stock-management/services/stock-management.service';
import { EStockReferenceType } from 'src/routes/stock-management/enums/stock.enum';
import { EPartIssueStatus } from 'src/routes/part-issue/enums/part-issue.enum';
import {
  IStoredPartIssueItem,
  toCancelledItems,
} from 'src/routes/part-issue/utils/part-issue-items.util';
import { getNetIssuedQty } from 'src/routes/billing/utils/billing.utils';
import { EUserRole } from 'src/common/dto/roles.enum';
import { VehicleOwnerSnapshot } from 'src/repository/customers-vehicle/customers-vehicle.schema';

interface IWorkOrderSystemFields {
  appointmentId?: string;
  workOrderType?: 'STANDARD' | 'WARRANTY';
  billingExempt?: boolean;
  warrantyClaimId?: string;
  status?: EWorkOrderStatus;
  /** Set by createInSession from the vehicle; callers' values are replaced. */
  ownerSnapshot?: VehicleOwnerSnapshot;
}

interface IWorkOrderPartIssue {
  issueNo: string;
  status: string;
  items: IStoredPartIssueItem[];
}

/** Part-issue statuses that may still hold reserved stock. */
const OPEN_PART_ISSUE_STATUSES: ReadonlySet<string> = new Set([
  EPartIssueStatus.REQUESTED,
  EPartIssueStatus.RESERVED,
  EPartIssueStatus.PARTIAL,
]);

@Injectable()
export class WorkOrderService {
  private readonly logger = new Logger(WorkOrderService.name);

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
    @InjectConnection('autoservice')
    private readonly connection: Connection,
    @Inject(QuotationRepository)
    private readonly quotationRepository: QuotationRepository,
    @Inject(StockManagementService)
    private readonly stockManagementService: StockManagementService,
  ) {}

  /**
   * Creates a work order and moves its vehicle into the matching status in
   * one transaction. Callers that already run a transaction pass their
   * session; otherwise this method opens its own.
   */
  async createWorkOrder(
    payload: CreateWorkOrderDto,
    user: AuthUser,
    session?: ClientSession,
    systemFields?: IWorkOrderSystemFields,
  ) {
    if (session) {
      return this.createInSession(payload, user, session, systemFields);
    }
    const ownSession = await this.connection.startSession();
    try {
      return await ownSession.withTransaction(() =>
        this.createInSession(payload, user, ownSession, systemFields),
      );
    } finally {
      await ownSession.endSession();
    }
  }

  private async createInSession(
    payload: CreateWorkOrderDto,
    user: AuthUser,
    session: ClientSession,
    systemFields?: IWorkOrderSystemFields,
  ) {
    await this.validateAdvisor(payload.advisor);
    const ownerSnapshot = await this.assertVehicleCanOpenWorkOrder(
      payload.vehicleId,
      session,
    );
    const workOrderNo = await this.documentNoService.generate(
      EDocumentType.WORK_ORDER,
    );

    const workOrder = await this.insertWorkOrder(
      payload,
      workOrderNo,
      user,
      session,
      { ...systemFields, ownerSnapshot },
    );

    await this.syncVehicleStatus(
      workOrder.vehicleId.toString(),
      systemFields?.status ?? EWorkOrderStatus.OPEN,
      user,
      session,
    );

    return workOrder;
  }

  /**
   * Owner decision D10: one open work order per vehicle. Returns the vehicle's
   * current owner, which the work order keeps (F-040).
   */
  private async assertVehicleCanOpenWorkOrder(
    vehicleId: string,
    session: ClientSession,
  ): Promise<VehicleOwnerSnapshot> {
    const owner = await this.customersVehicleRepository.findOwnerById(
      vehicleId,
      session,
    );
    if (!owner) {
      throw new BusinessException(
        '4040',
        'Vehicle not found',
        HttpStatus.NOT_FOUND,
      );
    }
    const openWorkOrderNo =
      await this.workOrderRepository.findOpenWorkOrderNoByVehicleId(
        vehicleId,
        session,
      );
    if (openWorkOrderNo) {
      throw this.openWorkOrderExists(openWorkOrderNo);
    }
    return owner;
  }

  private async insertWorkOrder(
    payload: CreateWorkOrderDto,
    workOrderNo: string,
    user: AuthUser,
    session: ClientSession,
    systemFields?: IWorkOrderSystemFields,
  ) {
    try {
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
      return workOrder;
    } catch (error) {
      // The partial unique index rejects a second open work order that a
      // concurrent request created after our check.
      if (isDuplicateKeyError(error)) {
        throw this.openWorkOrderExists();
      }
      throw error;
    }
  }

  private openWorkOrderExists(workOrderNo?: string): BusinessException {
    const suffix = workOrderNo ? ` (${workOrderNo})` : '';
    return new BusinessException(
      '4090',
      `This vehicle already has an open work order${suffix}`,
      HttpStatus.CONFLICT,
    );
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
  /**
   * Claims the work order for a part-issue creation inside the caller's
   * transaction: a concurrent creation for the same job conflicts and is
   * retried against the committed result (F-021).
   */
  async lockForPartIssue(
    workOrderId: string,
    session: ClientSession,
  ): Promise<void> {
    const locked = await this.workOrderRepository.bumpPartIssueRevision(
      workOrderId,
      session,
    );
    if (!locked) {
      throw new BusinessException(
        '4040',
        'Work order not found',
        HttpStatus.NOT_FOUND,
      );
    }
  }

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
    if (user.role === EUserRole.Mechanic) {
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

  /** Edits work-order details. Completed or cancelled orders are frozen. */
  async updateWorkOrder(
    workOrderNo: string,
    payload: UpdateWorkOrderDto,
    user: AuthUser,
    session?: ClientSession,
  ) {
    const current = await this.workOrderRepository.getByWorkOrderNo(
      workOrderNo,
      session,
    );
    if (!current) {
      throw new BusinessException('4040', 'Work order not found');
    }
    this.assertEditable(current.status);
    await this.validateAdvisor(payload.advisor);
    const workOrder = await this.workOrderRepository.updateWorkOrder(
      workOrderNo,
      payload,
      user,
      session,
    );

    if (!workOrder) {
      throw this.closedWorkOrder();
    }

    return workOrder;
  }

  private assertEditable(status: EWorkOrderStatus): void {
    if (CLOSED_WORK_ORDER_STATUSES.includes(status)) {
      throw this.closedWorkOrder();
    }
  }

  private closedWorkOrder(): BusinessException {
    return new BusinessException(
      '4090',
      'A completed or cancelled work order cannot be edited',
      HttpStatus.CONFLICT,
    );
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
    const allowedRoles: ReadonlySet<string> = new Set([
      EUserRole.Admin,
      EUserRole.Manager,
      EUserRole.SystemOwner,
    ]);
    if (
      !advisor ||
      advisor.activeFlag === false ||
      !allowedRoles.has(advisor.role)
    ) {
      throw new BusinessException(
        '4001',
        'Advisor must be an active admin, manager or system owner',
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
      if (status === EWorkOrderStatus.CANCELLED) {
        return this.cancelWorkOrder(workOrderNo, user, session);
      }
      const foundWorkOrder = await this.getWorkOrderByNo(workOrderNo, session);
      if (
        status === EWorkOrderStatus.QC_APPROVED &&
        user.role !== EUserRole.Admin &&
        user.role !== EUserRole.Manager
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
        foundWorkOrder.status,
        status,
        user,
        session,
      );
      if (!workOrder) throw this.statusChanged(workOrderNo);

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

  /**
   * Owner decision D5: a work order may be deleted only when it has no
   * financial or stock history (no invoice, even voided; no prepayment,
   * even refunded; no part ever issued). Open reservations, part issues and
   * quotations are cleaned up in the same transaction. Soft delete.
   */
  async deleteWorkOrder(workOrderNo: string, user: AuthUser) {
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(() =>
        this.deleteInSession(workOrderNo, user, session),
      );
      return { success: true };
    } finally {
      await session.endSession();
    }
  }

  private async deleteInSession(
    workOrderNo: string,
    user: AuthUser,
    session: ClientSession,
  ): Promise<void> {
    const workOrder = await this.getWorkOrderByNo(workOrderNo, session);
    if (workOrder.status === EWorkOrderStatus.COMPLETED) {
      throw this.deleteBlocked('A completed work order cannot be deleted');
    }

    const partIssues = await this.partIssueRepository.getPartIssueByWorkOrderNo(
      workOrderNo,
      session,
    );
    await this.assertDeletable(workOrder, partIssues, session);
    await this.releaseOpenWork(workOrder, partIssues, user, session);

    const deleted = await this.workOrderRepository.softDeleteByWorkOrderNo(
      workOrderNo,
      user,
      session,
    );
    if (!deleted) {
      throw new BusinessException('5004', 'Failed to delete work order');
    }
    if (workOrder.status !== EWorkOrderStatus.CANCELLED) {
      await this.syncVehicleStatus(
        this.getVehicleId(workOrder.vehicleId),
        EWorkOrderStatus.CANCELLED,
        user,
        session,
      );
    }
  }

  private async assertDeletable(
    workOrder: { _id: { toString(): string }; workOrderNo: string },
    partIssues: ReadonlyArray<{
      items: ReadonlyArray<{ issuedQty: number }>;
    }>,
    session: ClientSession,
  ): Promise<void> {
    const hasEverIssuedParts = partIssues.some((issue) =>
      issue.items.some((item) => item.issuedQty > 0),
    );
    if (hasEverIssuedParts) {
      throw this.deleteBlocked(
        'Parts were issued for this work order; cancel it instead of deleting',
      );
    }

    const workOrderId = workOrder._id.toString();
    const [activeInvoice, voidedInvoice, prepayments] = await Promise.all([
      this.invoiceRepository.findByWorkOrderId(workOrderId, session),
      this.invoiceRepository.findVoidedByWorkOrderId(workOrderId, session),
      this.workOrderPaymentRepository.findByWorkOrderNo(
        workOrder.workOrderNo,
        session,
      ),
    ]);
    if (activeInvoice || voidedInvoice) {
      throw this.deleteBlocked(
        'An invoice was issued for this work order; cancel it instead of deleting',
      );
    }
    if (prepayments.length) {
      throw this.deleteBlocked(
        'Payments were recorded for this work order; cancel it instead of deleting',
      );
    }
  }

  /** Another request changed the status after it was read (F-024). */
  private statusChanged(workOrderNo: string): BusinessException {
    return new BusinessException(
      '4090',
      `Work order ${workOrderNo} status changed; refresh and retry`,
      HttpStatus.CONFLICT,
    );
  }

  private deleteBlocked(message: string): BusinessException {
    return new BusinessException('4090', message, HttpStatus.CONFLICT);
  }

  async getWorkOrdersWithPagination(
    query: GetWorkOrdersWithPaginationDto,
    sortBy: SortCriterial,
    user?: AuthUser,
  ) {
    try {
      const { page, limit, skip } = getPagination(query);

      const assignedWorkOrderNos =
        user?.role === EUserRole.Mechanic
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

      // One task query for the whole page, not one per work order (F-058).
      const tasks = await this.taskRepository.getByWorkOrderNos(
        result.data.map((workOrder) => workOrder.workOrderNo),
      );
      const tasksByWorkOrderNo = new Map<string, typeof tasks>();
      for (const task of tasks) {
        const group = tasksByWorkOrderNo.get(task.workOrderNo) ?? [];
        group.push(task);
        tasksByWorkOrderNo.set(task.workOrderNo, group);
      }
      const data = result.data.map((workOrder) =>
        this.attachProgress(
          workOrder,
          tasksByWorkOrderNo.get(workOrder.workOrderNo) ?? [],
        ),
      );
      return { ...result, data };
    } catch (error) {
      this.logger.error(
        `Error getting customer vehicle: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }
  }

  private async withProgress<T extends { workOrderNo: string }>(workOrder: T) {
    const tasks = await this.taskRepository.getByWorkOrderNo(
      workOrder.workOrderNo,
    );
    return this.attachProgress(workOrder, tasks);
  }

  private attachProgress<T>(
    workOrder: T,
    tasks: Parameters<typeof calculateWorkOrderProgress>[0],
  ) {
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
      if (this.hasUndisposedPrepayment(prepayments)) {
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

  /**
   * Cancels a work order in one transaction: open part issues are cancelled
   * and their reservations released, unapproved quotations are cancelled.
   * Refused while parts are out of stock, an invoice is active or a
   * prepayment still needs a refund or credit.
   */
  async cancelWorkOrder(
    workOrderNo: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    if (session) return this.cancelInSession(workOrderNo, user, session);

    const ownSession = await this.connection.startSession();
    try {
      return await ownSession.withTransaction(() =>
        this.cancelInSession(workOrderNo, user, ownSession),
      );
    } finally {
      await ownSession.endSession();
    }
  }

  private async cancelInSession(
    workOrderNo: string,
    user: AuthUser,
    session: ClientSession,
  ) {
    const workOrder = await this.getWorkOrderByNo(workOrderNo, session);
    this.validateStatusTransition(workOrder.status, EWorkOrderStatus.CANCELLED);

    const partIssues = await this.partIssueRepository.getPartIssueByWorkOrderNo(
      workOrderNo,
      session,
    );
    await this.assertCancellable(workOrder, partIssues, session);

    await this.releaseOpenWork(workOrder, partIssues, user, session);

    const result = await this.workOrderRepository.updateStatus(
      workOrder._id.toString(),
      workOrder.status,
      EWorkOrderStatus.CANCELLED,
      user,
      session,
    );
    if (!result) throw this.statusChanged(workOrderNo);
    await this.syncVehicleStatus(
      this.getVehicleId(workOrder.vehicleId),
      EWorkOrderStatus.CANCELLED,
      user,
      session,
    );
    return result;
  }

  /** Cancels open part issues (releasing reservations) and unapproved quotations. */
  private async releaseOpenWork(
    workOrder: { _id: { toString(): string }; workOrderNo: string },
    partIssues: readonly IWorkOrderPartIssue[],
    user: AuthUser,
    session: ClientSession,
  ): Promise<void> {
    const remark = `Released because work order ${workOrder.workOrderNo} was closed without delivery`;
    for (const issue of partIssues) {
      if (!OPEN_PART_ISSUE_STATUSES.has(issue.status)) continue;
      await this.cancelOpenPartIssue(issue, remark, user, session);
    }
    await this.quotationRepository.cancelOpenByWorkOrderId(
      workOrder._id.toString(),
      user,
      session,
    );
  }

  private async assertCancellable(
    workOrder: { _id: { toString(): string }; workOrderNo: string },
    partIssues: ReadonlyArray<{
      items: ReadonlyArray<{ issuedQty: number; returnedQty?: number }>;
    }>,
    session: ClientSession,
  ): Promise<void> {
    const hasPartsOut = partIssues.some((issue) =>
      issue.items.some((item) => getNetIssuedQty(item) > 0),
    );
    if (hasPartsOut) {
      throw new BusinessException(
        '4009',
        'Return all issued parts to stock before cancelling the work order',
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
    if (invoice) {
      throw new BusinessException(
        '4009',
        'Void the invoice before cancelling the work order',
      );
    }

    const prepayments = await this.workOrderPaymentRepository.findByWorkOrderNo(
      workOrder.workOrderNo,
      session,
    );
    if (this.hasUndisposedPrepayment(prepayments)) {
      throw new BusinessException(
        '4009',
        'Refund or carry forward all work order prepayments as customer credit before cancelling',
      );
    }
  }

  private async cancelOpenPartIssue(
    issue: IWorkOrderPartIssue,
    remark: string,
    user: AuthUser,
    session: ClientSession,
  ): Promise<void> {
    for (const item of issue.items) {
      if (item.reservedQty <= 0) continue;
      await this.stockManagementService.releaseReservation(
        item.productId.toString(),
        {
          quantity: item.reservedQty,
          referenceType: EStockReferenceType.PART_ISSUE,
          referenceId: issue.issueNo,
          remark,
        },
        user,
        session,
      );
    }
    const cancelled = await this.partIssueRepository.cancel(
      issue.issueNo,
      {
        items: toCancelledItems(issue.items),
        remark,
        updatedBy: user.publicId,
      },
      session,
    );
    if (!cancelled) {
      throw new BusinessException(
        '4090',
        `Part issue ${issue.issueNo} changed; refresh and retry`,
      );
    }
  }

  /** True while any prepayment still has money not allocated, refunded or credited. */
  private hasUndisposedPrepayment(
    prepayments: ReadonlyArray<{
      amount?: number;
      allocatedAmount?: number;
      refundedAmount?: number;
      creditedAmount?: number;
    }>,
  ): boolean {
    return prepayments.some(
      (payment) =>
        Number(payment.amount ?? 0) -
          Number(payment.allocatedAmount ?? 0) -
          Number(payment.refundedAmount ?? 0) -
          Number(payment.creditedAmount ?? 0) >
        0.005,
    );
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
