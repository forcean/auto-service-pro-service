import { Inject, Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession, Connection } from 'mongoose';
import { AuthUser } from 'src/types/user.type';
import { EUserRole } from 'src/common/dto/roles.enum';
import { WorkOrderService } from '../../work-order/services/work-order.service';
import {
  CreateWorkOrderTaskDto,
  ApproveAdditionalProblemDto,
  getWorkOrderTasksWithPaginationDto,
  MyAssignmentsQueryDto,
  ReportAdditionalProblemDto,
  RejectAdditionalProblemDto,
  UpdateWorkOrderTaskDto,
} from '../dtos/task.dto';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { DocumentNoService } from 'src/common/services/document-no.service';
import { WorkOrderTaskRepository } from 'src/repository/work-order-task/work-order-task.repository';
import { QuotationRepository } from 'src/repository/quotation/quotation.repository';
import { SortCriterial } from 'src/common/pipes/parse-sort.pipe';
import { getPagination } from 'src/common/utils/pagination.util';
import {
  ETaskBlockedReason,
  ETaskQcResult,
  ETaskQcReviewSource,
  ETaskStatus,
  ETaskType,
} from '../enums/task.enum';
import { EAdditionalProblemStatus } from '../enums/task.enum';
import { ITaskQcReview } from '../interfaces/task.interface';
import { EQuotationStatus } from '../../quotation/enums/quotation.enum';
import { EWorkOrderStatus } from '../../work-order/enums/work-order.enum';
import { getActiveRequiredExecutionTasks } from '../../work-order/utils/work-order-progress.util';

const ADDITIONAL_PROBLEM_APPROVER_ROLES: ReadonlySet<string> = new Set([
  EUserRole.SystemOwner,
  EUserRole.Admin,
  EUserRole.Manager,
]);

@Injectable()
export class TaskService {
  constructor(
    @Inject(WorkOrderTaskRepository)
    private readonly taskRepository: WorkOrderTaskRepository,
    @Inject(QuotationRepository)
    private readonly quotationRepository: QuotationRepository,
    @Inject(WorkOrderService)
    private readonly workOrderService: WorkOrderService,
    @Inject(DocumentNoService)
    private readonly documentNoService: DocumentNoService,
    @InjectConnection('autoservice')
    private readonly connection: Connection,
  ) {}

  async createTask(payload: CreateWorkOrderTaskDto, user: AuthUser) {
    try {
      const workOrder = await this.workOrderService.getWorkOrderByNo(
        payload.workOrderNo,
      );

      if (!workOrder) {
        throw new BusinessException('4040', 'Work Order not found');
      }

      const taskCreationStatuses = new Set([
        EWorkOrderStatus.WAITING_ASSIGNMENT,
        EWorkOrderStatus.IN_PROGRESS,
        EWorkOrderStatus.REWORK,
      ]);
      if (!taskCreationStatuses.has(workOrder.status)) {
        throw new BusinessException(
          '4001',
          'Tasks can only be created while work is awaiting or undergoing repair',
        );
      }
      if (payload.status && payload.status !== ETaskStatus.WAITING) {
        throw new BusinessException(
          '4001',
          'New tasks must start in WAITING status',
        );
      }

      const taskNo = await this.documentNoService.generateTaskNo(
        payload.workOrderNo,
      );

      let isRework = false;

      if (payload.isRework !== undefined) {
        isRework = payload.isRework;
      }

      const taskType =
        payload.taskType ?? (isRework ? ETaskType.REWORK : ETaskType.EXECUTION);
      await this.validateParentTask(payload.workOrderNo, payload.parentTaskNo);
      await this.validateDependencies(payload.workOrderNo, payload.dependsOn);

      const task = await this.taskRepository.createTask(
        {
          workOrderNo: workOrder.workOrderNo,
          taskNo,
          title: payload.title,
          description: payload.description,
          priority: payload.priority,
          status: payload.status ?? ETaskStatus.WAITING,
          taskType,
          parentTaskNo: payload.parentTaskNo,
          isRequired: payload.isRequired ?? true,
          dependsOn: payload.dependsOn ?? [],
          sortOrder: payload.sortOrder ?? 0,
          estimateMinute: payload.estimateMinute,
          actualMinute: payload.actualMinute,
          plannedStartDate: payload.plannedStartDate
            ? new Date(payload.plannedStartDate)
            : undefined,

          plannedFinishDate: payload.plannedFinishDate
            ? new Date(payload.plannedFinishDate)
            : undefined,
          mechanics:
            payload.mechanics?.map((item) => ({
              mechanicId: item.mechanicId,
              mechanicName: item.mechanicName,
            })) ?? [],
          remark: payload.remark,
          isRework,
        },
        user,
      );

      if (!task) {
        throw new BusinessException('5001', 'Failed to create task');
      }

      return task;
    } catch (error) {
      throw error;
    }
  }

  async updateTask(
    taskNo: string,
    payload: UpdateWorkOrderTaskDto,
    user: AuthUser,
  ) {
    try {
      const task = await this.getTaskByNo(taskNo);
      if (user.role === EUserRole.Mechanic) {
        this.ensureAssignedMechanic(task, user);
        const allowedFields = new Set([
          'actualMinute',
          'progress',
          'remark',
          'description',
        ]);
        if (Object.keys(payload).some((field) => !allowedFields.has(field))) {
          throw new BusinessException(
            '4030',
            'Mechanics can update execution details only',
          );
        }
      }

      const workOrder = await this.workOrderService.getWorkOrderByNo(
        task.workOrderNo,
      );
      const hasPendingTaskProblem = task.additionalProblems?.some(
        (problem: any) => problem.status === EAdditionalProblemStatus.PENDING,
      );
      if (
        (workOrder.status === EWorkOrderStatus.HOLD ||
          workOrder.status === EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL) &&
        (await this.taskRepository.hasPendingAdditionalProblems(
          task.workOrderNo,
        ))
      ) {
        throw new BusinessException(
          '4001',
          'Tasks cannot be changed while an additional problem is awaiting review',
        );
      }
      if (hasPendingTaskProblem) {
        throw new BusinessException(
          '4001',
          'This task is paused while its additional problem is awaiting review',
        );
      }

      if (task.status === ETaskStatus.FINISHED) {
        throw new BusinessException('4001', 'Completed task cannot update');
      }

      if (task.status === ETaskStatus.CANCELLED) {
        throw new BusinessException('4001', 'Cancelled task cannot update');
      }

      await this.validateParentTask(
        task.workOrderNo,
        payload.parentTaskNo,
        taskNo,
      );
      await this.validateDependencies(
        task.workOrderNo,
        payload.dependsOn,
        taskNo,
      );

      const { handoffNote, ...taskPayload } = payload;
      const requestedMechanics = taskPayload.mechanics;
      const previousMechanics = task.mechanics ?? [];
      const mechanicsChanged =
        requestedMechanics !== undefined &&
        [...previousMechanics.map((mechanic) => String(mechanic.mechanicId))]
          .sort()
          .join('|') !==
          [...requestedMechanics.map((mechanic) => String(mechanic.mechanicId))]
            .sort()
            .join('|');
      const assignmentChange = mechanicsChanged
        ? {
            previousMechanics: previousMechanics.map((mechanic) => ({
              mechanicId: String(mechanic.mechanicId),
              mechanicName: mechanic.mechanicName,
            })),
            nextMechanics: requestedMechanics!.map((mechanic) => ({
              mechanicId: mechanic.mechanicId,
              mechanicName: mechanic.mechanicName,
            })),
            changedBy: user.publicId,
            changedAt: new Date(),
            handoffNote: handoffNote?.trim() || undefined,
          }
        : undefined;

      const result = await this.taskRepository.updateTask(
        taskNo,
        {
          ...taskPayload,
          plannedStartDate: taskPayload.plannedStartDate
            ? new Date(taskPayload.plannedStartDate)
            : undefined,
          plannedFinishDate: taskPayload.plannedFinishDate
            ? new Date(taskPayload.plannedFinishDate)
            : undefined,
        },
        user,
        undefined,
        false,
        assignmentChange,
      );

      if (!result) {
        throw new BusinessException('5002', 'Failed to update task');
      }

      return result;
    } catch (error) {
      throw error;
    }
  }

  async deleteTask(taskNo: string, user: AuthUser) {
    try {
      const task = await this.getTaskByNo(taskNo);

      if (
        task.additionalProblems?.some(
          (problem: any) => problem.status === EAdditionalProblemStatus.PENDING,
        )
      ) {
        throw new BusinessException(
          '4001',
          'A task with a pending additional problem cannot be deleted',
        );
      }

      if (task.status === ETaskStatus.IN_PROGRESS) {
        throw new BusinessException('4002', 'Cannot delete running task');
      }

      const result = await this.taskRepository.softDelete(taskNo, user);

      if (!result) {
        throw new BusinessException('5004', 'Failed to delete task');
      }

      return {
        success: true,
      };
    } catch (error) {
      throw error;
    }
  }

  async getTaskByNo(taskNo: string, session?: ClientSession) {
    try {
      const task = await this.taskRepository.getByTaskNo(taskNo, session);

      if (!task) {
        throw new BusinessException('4040', 'Task not found');
      }

      return task;
    } catch (error) {
      throw error;
    }
  }

  async getTasksByWorkOrderNo(workOrderNo: string) {
    return this.taskRepository.getByWorkOrderNo(workOrderNo);
  }

  async getTasksByWorkOrderNos(workOrderNos: readonly string[]) {
    return this.taskRepository.getByWorkOrderNos(workOrderNos);
  }

  async getTaskForUser(taskNo: string, user: AuthUser) {
    const task = await this.getTaskByNo(taskNo);
    if (user.role === EUserRole.Mechanic) {
      this.ensureAssignedMechanic(task, user);
    }
    return task;
  }

  async getTasksWithPagination(
    query: getWorkOrderTasksWithPaginationDto,
    sortBy: SortCriterial,
    user: AuthUser,
  ) {
    try {
      const { page, limit, skip } = getPagination(query);
      let mechanicId: string | undefined;

      if (user.role === EUserRole.Mechanic) {
        if (!query.workOrderNo) {
          throw new BusinessException(
            '4030',
            'Mechanics can only view tasks for assigned work orders',
          );
        }
        mechanicId = String(
          (user as AuthUser & { _id?: unknown })._id ?? user.id,
        );
        const assignedWorkOrderNos =
          await this.taskRepository.getAssignedWorkOrderNos(mechanicId);
        if (!assignedWorkOrderNos.includes(query.workOrderNo)) {
          throw new BusinessException('4040', 'Task not found');
        }
      }

      return this.taskRepository.findAllWithPaginated(
        { page, limit, skip },
        query,
        sortBy,
        mechanicId,
      );
    } catch (error) {
      throw error;
    }
  }

  async getPendingAdditionalProblems(
    query: getWorkOrderTasksWithPaginationDto,
    user: AuthUser,
  ) {
    const allowedRoles = new Set([
      EUserRole.SystemOwner,
      EUserRole.Admin,
      EUserRole.Manager,
      EUserRole.Sale,
    ]);
    if (!allowedRoles.has(user.role as EUserRole)) {
      throw new BusinessException(
        '4030',
        'Role is not allowed to review additional problems',
      );
    }
    const { page, limit, skip } = getPagination(query);
    return this.taskRepository.findPendingAdditionalProblems({
      page,
      limit,
      skip,
    });
  }

  async getMyAssignments(query: MyAssignmentsQueryDto, user: AuthUser) {
    const { page, limit, skip } = getPagination(query);
    const userId = String(
      (user as AuthUser & { _id?: unknown })._id ?? user.id,
    );
    const result = await this.taskRepository.findMyAssignmentsPaginated(
      { page, limit, skip },
      query,
      userId,
    );
    if (user.role !== EUserRole.Mechanic) return result;

    return {
      ...result,
      data: result.data.map((task) => ({
        ...task,
        workOrder: task.workOrder
          ? {
              ...task.workOrder,
              vehicle: task.workOrder.vehicle
                ? {
                    ...task.workOrder.vehicle,
                    phoneNumber: undefined,
                  }
                : task.workOrder.vehicle,
            }
          : task.workOrder,
      })),
    };
  }

  async updateStatus(
    taskNo: string,
    status: ETaskStatus,
    user: AuthUser,
    blockedReason?: ETaskBlockedReason,
    remark?: string,
    qcResult?: ETaskQcResult,
    qcReason?: string,
  ) {
    try {
      const task = await this.getTaskByNo(taskNo);
      if (user.role === EUserRole.Mechanic) {
        this.ensureAssignedMechanic(task, user);
      }

      const workOrder = await this.workOrderService.getWorkOrderByNo(
        task.workOrderNo,
      );
      const hasPendingTaskProblem = task.additionalProblems?.some(
        (problem: any) => problem.status === EAdditionalProblemStatus.PENDING,
      );
      if (
        (workOrder.status === EWorkOrderStatus.HOLD ||
          workOrder.status === EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL) &&
        (await this.taskRepository.hasPendingAdditionalProblems(
          task.workOrderNo,
        ))
      ) {
        throw new BusinessException(
          '4001',
          'Tasks cannot be changed while an additional problem is awaiting review',
        );
      }
      if (hasPendingTaskProblem) {
        throw new BusinessException(
          '4001',
          'This task is paused while its additional problem is awaiting review',
        );
      }

      if (task.taskType === ETaskType.GROUP) {
        throw new BusinessException(
          '4004',
          'Group task status is calculated from its child tasks',
        );
      }

      const isQcPass =
        task.status === ETaskStatus.QUALITY_CHECK &&
        status === ETaskStatus.FINISHED;
      const isQcFail =
        task.status === ETaskStatus.QUALITY_CHECK &&
        status === ETaskStatus.IN_PROGRESS;
      if (isQcPass || isQcFail || qcResult || qcReason) {
        this.ensureRepairApprover(user);
      }
      const expectedQcResult = isQcPass
        ? ETaskQcResult.PASS
        : isQcFail
          ? ETaskQcResult.FAIL
          : undefined;
      if (qcResult && qcResult !== expectedQcResult) {
        throw new BusinessException(
          '4001',
          'QC result does not match the task status transition',
        );
      }
      if (qcReason && !isQcFail) {
        throw new BusinessException(
          '4001',
          'QC failure reason is only valid when returning a task for rework',
        );
      }

      if (
        task.status === ETaskStatus.FINISHED &&
        status === ETaskStatus.IN_PROGRESS
      ) {
        const workOrder = await this.workOrderService.getWorkOrderByNo(
          task.workOrderNo,
        );
        if (workOrder.status !== EWorkOrderStatus.REWORK) {
          throw new BusinessException(
            '4004',
            'A finished task can only be reopened after QC sends the work order back for rework',
          );
        }
      }

      this.validateStatus(task.status, status);

      if (status === ETaskStatus.ASSIGNED && !task.mechanics?.length) {
        throw new BusinessException(
          '4001',
          'At least one mechanic must be assigned before confirming task assignment',
        );
      }

      if (status === ETaskStatus.FINISHED) {
        return this.finishTask(taskNo, user);
      }

      const metaData = this.syncStatusMetaData(status);
      const updatePayload = {
        status,
        blockedReason:
          status === ETaskStatus.PAUSED
            ? (blockedReason ?? task.blockedReason ?? ETaskBlockedReason.OTHER)
            : undefined,
        remark: remark ?? task.remark,
        ...(status === ETaskStatus.IN_PROGRESS &&
        (task.status === ETaskStatus.QUALITY_CHECK ||
          task.status === ETaskStatus.FINISHED)
          ? { progress: 0, finishedAt: null }
          : {}),
        ...metaData,
      };

      let result;
      if (isQcFail) {
        const reason = qcReason?.trim() || this.latestQcFailureReason(remark);
        if (!reason) {
          throw new BusinessException('4001', 'QC failure reason is required');
        }

        const qcReview: ITaskQcReview = {
          result: ETaskQcResult.FAIL,
          reason,
          reviewedBy: user.publicId,
          reviewedAt: new Date(),
        };
        result = await this.taskRepository.updateTaskWithQcReview(
          taskNo,
          ETaskStatus.QUALITY_CHECK,
          { ...updatePayload, remark: undefined },
          [...this.legacyQcReviews(task.remark), qcReview],
          this.removeQcFailureReasons(remark ?? task.remark),
          user,
        );
      } else {
        result = await this.taskRepository.updateTask(
          taskNo,
          updatePayload,
          user,
          undefined,
          status !== ETaskStatus.PAUSED,
        );
      }

      if (!result) {
        throw new BusinessException('5003', 'Failed to update task status');
      }

      if (status === ETaskStatus.IN_PROGRESS) {
        const workOrder = await this.workOrderService.getWorkOrderByNo(
          task.workOrderNo,
        );
        if (
          workOrder.status === EWorkOrderStatus.WAITING_ASSIGNMENT ||
          workOrder.status === EWorkOrderStatus.HOLD ||
          (workOrder.status === EWorkOrderStatus.REWORK &&
            task.status !== ETaskStatus.QUALITY_CHECK &&
            task.status !== ETaskStatus.FINISHED)
        ) {
          await this.workOrderService.updateStatus(
            task.workOrderNo,
            EWorkOrderStatus.IN_PROGRESS,
            user,
          );
        } else if (workOrder.status === EWorkOrderStatus.REWORK) {
          await this.checkAllQcDecisionsResolved(task.workOrderNo, user);
        }
      }

      if (status === ETaskStatus.QUALITY_CHECK) {
        await this.checkAllTasksSubmittedForQc(task.workOrderNo, user);
      }

      return result;
    } catch (error) {
      throw error;
    }
  }

  async reportAdditionalProblem(
    taskNo: string,
    problem: ReportAdditionalProblemDto,
    user: AuthUser,
  ) {
    const session = await this.connection.startSession();
    try {
      let result: any;
      await session.withTransaction(async () => {
        const task = await this.getTaskByNo(taskNo, session);
        if (user.role === EUserRole.Mechanic) {
          this.ensureAssignedMechanic(task, user);
        }
        if (
          task.status === ETaskStatus.FINISHED ||
          task.status === ETaskStatus.CANCELLED
        ) {
          throw new BusinessException(
            '4001',
            'Completed or cancelled task cannot report problem',
          );
        }
        const duplicatePendingProblem = task.additionalProblems?.some(
          (item: any) =>
            item.description === problem.description &&
            item.status === EAdditionalProblemStatus.PENDING,
        );
        if (
          !duplicatePendingProblem &&
          (await this.taskRepository.hasPendingAdditionalProblems(
            task.workOrderNo,
            session,
          ))
        ) {
          throw new BusinessException(
            '4001',
            'Resolve the pending additional problem before reporting another',
          );
        }
        const workOrder = await this.workOrderService.getWorkOrderByNo(
          task.workOrderNo,
          session,
        );
        if (
          !duplicatePendingProblem &&
          task.status !== ETaskStatus.IN_PROGRESS
        ) {
          throw new BusinessException(
            '4001',
            'Additional problems can only be reported while the task is in progress',
          );
        }
        if (
          workOrder.status !== EWorkOrderStatus.IN_PROGRESS &&
          workOrder.status !== EWorkOrderStatus.REWORK &&
          !(
            (workOrder.status === EWorkOrderStatus.HOLD ||
              workOrder.status ===
                EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL) &&
            duplicatePendingProblem
          )
        ) {
          throw new BusinessException(
            '4001',
            'Additional problems can only be reported while repair work is active',
          );
        }
        result = duplicatePendingProblem
          ? task
          : await this.taskRepository.addProblem(
              taskNo,
              {
                description: problem.description,
                createdBy: user.publicId,
                reportedAgainstQuotationId: workOrder.currentQuotationId,
              },
              session,
            );
        if (!result) {
          throw new BusinessException(
            '5003',
            'Failed to report additional problem',
          );
        }
        const pausedTask = await this.taskRepository.updateTask(
          taskNo,
          {
            status: ETaskStatus.PAUSED,
            blockedReason: ETaskBlockedReason.WAITING_APPROVAL,
          },
          user,
          session,
        );
        if (!pausedTask) {
          throw new BusinessException(
            '5003',
            'Failed to pause the task for additional problem review',
          );
        }
        result = pausedTask;
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  async approveAdditionalProblem(
    taskNo: string,
    problemId: string,
    payload: ApproveAdditionalProblemDto,
    user: AuthUser,
  ) {
    this.ensureAdditionalProblemApprover(user);
    const session = await this.connection.startSession();
    try {
      let reworkTask: any;
      await session.withTransaction(async () => {
        const task = await this.getTaskByNo(taskNo, session);
        const problem = task.additionalProblems?.find(
          (item: any) => item._id.toString() === problemId,
        );
        if (!problem) {
          throw new BusinessException('4042', 'Additional problem not found');
        }
        if (problem.status !== EAdditionalProblemStatus.PENDING) {
          throw new BusinessException(
            '4005',
            'Additional problem already reviewed',
          );
        }
        const quotation = await this.quotationRepository.getQuotationById(
          payload.quotationId,
          session,
        );
        if (!quotation) {
          throw new BusinessException('4040', 'Quotation not found');
        }
        if (
          quotation.status !== EQuotationStatus.APPROVED ||
          !quotation.isLatest
        ) {
          throw new BusinessException(
            '4006',
            'The latest additional repair quotation must be approved first',
          );
        }
        const quotedAt = new Date(quotation.createdAt).getTime();
        const reportedAt = new Date(problem.createdAt ?? '').getTime();
        const reportedAgainstQuotationId =
          problem.reportedAgainstQuotationId?.toString();
        if (
          quotation.additionalProblemId &&
          quotation.additionalProblemId.toString() !== problemId
        ) {
          throw new BusinessException(
            '4006',
            'Quotation does not belong to this additional problem',
          );
        }
        if (
          quotation.version <= 1 ||
          !Number.isFinite(quotedAt) ||
          !Number.isFinite(reportedAt) ||
          quotedAt < reportedAt ||
          (reportedAgainstQuotationId &&
            quotation._id.toString() === reportedAgainstQuotationId)
        ) {
          throw new BusinessException(
            '4006',
            'Approve a new quotation revision created after the additional problem was reported',
          );
        }

        const workOrder = await this.workOrderService.getWorkOrderByNo(
          task.workOrderNo,
          session,
        );
        const quotationWorkOrder = quotation.workOrderId as any;
        const quotationWorkOrderId = quotationWorkOrder._id
          ? quotationWorkOrder._id.toString()
          : quotationWorkOrder.toString();
        if (quotationWorkOrderId !== workOrder._id.toString()) {
          throw new BusinessException(
            '4007',
            'Quotation does not belong to this Work Order',
          );
        }
        if (
          workOrder.currentQuotationId &&
          String(workOrder.currentQuotationId) !== String(payload.quotationId)
        ) {
          throw new BusinessException(
            '4001',
            'Only the current quotation can approve an additional repair',
          );
        }
        if (
          (workOrder.status === EWorkOrderStatus.HOLD ||
            workOrder.status === EWorkOrderStatus.IN_PROGRESS ||
            workOrder.status === EWorkOrderStatus.REWORK) &&
          quotation.additionalProblemId?.toString() !== problemId
        ) {
          throw new BusinessException(
            '4006',
            'Quotation must be linked to this additional problem',
          );
        }
        if (
          workOrder.status !== EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL &&
          workOrder.status !== EWorkOrderStatus.HOLD &&
          workOrder.status !== EWorkOrderStatus.IN_PROGRESS &&
          workOrder.status !== EWorkOrderStatus.REWORK
        ) {
          throw new BusinessException(
            '4001',
            'Work order is not awaiting an additional repair decision',
          );
        }

        const approvedTask = await this.taskRepository.approveProblem(
          taskNo,
          problemId,
          user,
          session,
        );
        if (!approvedTask) {
          throw new BusinessException(
            '5006',
            'Failed to approve additional problem',
          );
        }
        const hasPendingProblems =
          await this.taskRepository.hasPendingAdditionalProblems(
            task.workOrderNo,
            session,
          );
        if (
          workOrder.status === EWorkOrderStatus.IN_PROGRESS ||
          workOrder.status === EWorkOrderStatus.REWORK ||
          !hasPendingProblems
        ) {
          await this.resumeTaskAfterAdditionalProblem(
            approvedTask,
            user,
            session,
          );
        }

        const taskNoForRework = await this.documentNoService.generateTaskNo(
          task.workOrderNo,
        );
        reworkTask = await this.taskRepository.createTask(
          {
            workOrderNo: task.workOrderNo,
            taskNo: taskNoForRework,
            title:
              payload.title || 'แก้ไขปัญหาเพิ่มเติม: ' + problem.description,
            description: problem.description,
            estimateMinute: payload.estimateMinute,
            status: ETaskStatus.WAITING,
            mechanics: [],
            remark: 'Created from approved additional problem',
            isRework: true,
          },
          user,
          session,
        );

        if (
          (workOrder.status === EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL ||
            workOrder.status === EWorkOrderStatus.HOLD) &&
          !hasPendingProblems
        ) {
          const resumeStatus = await this.getAdditionalProblemResumeStatus(
            task.workOrderNo,
            session,
          );
          await this.workOrderService.updateStatus(
            task.workOrderNo,
            resumeStatus,
            user,
            session,
          );
        }
        await this.resumeActiveReworkStatus(
          task.workOrderNo,
          workOrder.status,
          user,
          session,
        );
      });
      return reworkTask;
    } finally {
      await session.endSession();
    }
  }

  async rejectAdditionalProblem(
    taskNo: string,
    problemId: string,
    payload: RejectAdditionalProblemDto,
    user: AuthUser,
  ) {
    this.ensureAdditionalProblemApprover(user);
    const session = await this.connection.startSession();
    try {
      let result: any;
      await session.withTransaction(async () => {
        const task = await this.getTaskByNo(taskNo, session);
        const problem = task.additionalProblems?.find(
          (item: any) => item._id.toString() === problemId,
        );
        if (!problem)
          throw new BusinessException('4042', 'Additional problem not found');
        if (problem.status !== EAdditionalProblemStatus.PENDING) {
          throw new BusinessException(
            '4005',
            'Additional problem already reviewed',
          );
        }

        result = await this.taskRepository.rejectProblem(
          taskNo,
          problemId,
          payload.reason,
          user,
          session,
        );
        if (!result)
          throw new BusinessException(
            '5007',
            'Failed to reject additional problem',
          );
        const workOrder = await this.workOrderService.getWorkOrderByNo(
          task.workOrderNo,
          session,
        );
        const hasPendingProblems =
          await this.taskRepository.hasPendingAdditionalProblems(
            task.workOrderNo,
            session,
          );
        if (
          workOrder.status === EWorkOrderStatus.IN_PROGRESS ||
          workOrder.status === EWorkOrderStatus.REWORK ||
          !hasPendingProblems
        ) {
          await this.resumeTaskAfterAdditionalProblem(result, user, session);
        }
        if (hasPendingProblems) return;

        const currentQuotationId = workOrder.currentQuotationId?.toString();
        const reportedAgainstQuotationId =
          problem.reportedAgainstQuotationId?.toString();
        const currentQuotation = currentQuotationId
          ? await this.quotationRepository.getQuotationById(
              currentQuotationId,
              session,
            )
          : null;
        const hasNewRevision =
          currentQuotation &&
          (reportedAgainstQuotationId
            ? currentQuotationId !== reportedAgainstQuotationId
            : Number(currentQuotation.version) > 1 &&
              new Date(currentQuotation.createdAt).getTime() >=
                new Date(problem.createdAt ?? '').getTime());
        if (hasNewRevision && currentQuotationId) {
          if (currentQuotation.status === EQuotationStatus.APPROVED) {
            throw new BusinessException(
              '4001',
              'A customer-approved additional quotation cannot be declined as a pending problem',
            );
          }
          const previousQuotation = reportedAgainstQuotationId
            ? await this.quotationRepository.getQuotationById(
                reportedAgainstQuotationId,
                session,
              )
            : await this.quotationRepository.findLatestApprovedByWorkOrder(
                workOrder._id.toString(),
                currentQuotationId,
                session,
              );
          if (
            !previousQuotation ||
            previousQuotation.status !== EQuotationStatus.APPROVED
          ) {
            throw new BusinessException(
              '4001',
              'An approved original quotation is required to decline the additional repair',
            );
          }
          if (
            currentQuotation.status === EQuotationStatus.DRAFT ||
            currentQuotation.status === EQuotationStatus.PENDING_APPROVAL
          ) {
            await this.quotationRepository.updateStatus(
              currentQuotationId,
              EQuotationStatus.CANCELLED,
              user,
              session,
            );
          }
          await this.quotationRepository.markOldVersion(
            currentQuotationId,
            user,
            session,
          );
          await this.quotationRepository.markLatestVersion(
            previousQuotation._id.toString(),
            user,
            session,
          );
          await this.workOrderService.updateCurrentQuotation(
            workOrder._id.toString(),
            previousQuotation._id.toString(),
            user,
            session,
          );
        }
        if (
          workOrder.status === EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL ||
          workOrder.status === EWorkOrderStatus.HOLD ||
          workOrder.status === EWorkOrderStatus.WAITING_APPROVAL
        ) {
          const resumeStatus = await this.getAdditionalProblemResumeStatus(
            task.workOrderNo,
            session,
          );
          await this.workOrderService.updateStatus(
            task.workOrderNo,
            resumeStatus,
            user,
            session,
          );
        }
        await this.resumeActiveReworkStatus(
          task.workOrderNo,
          workOrder.status,
          user,
          session,
        );
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  private validateStatus(current: ETaskStatus, next: ETaskStatus) {
    const statusFlow: Record<ETaskStatus, ETaskStatus[]> = {
      [ETaskStatus.WAITING]: [ETaskStatus.ASSIGNED, ETaskStatus.CANCELLED],
      [ETaskStatus.ASSIGNED]: [ETaskStatus.IN_PROGRESS, ETaskStatus.CANCELLED],
      [ETaskStatus.IN_PROGRESS]: [
        ETaskStatus.PAUSED,
        ETaskStatus.FINISHED,
        ETaskStatus.CANCELLED,
        ETaskStatus.QUALITY_CHECK,
      ],
      [ETaskStatus.QUALITY_CHECK]: [
        ETaskStatus.FINISHED,
        ETaskStatus.IN_PROGRESS,
      ],
      [ETaskStatus.PAUSED]: [ETaskStatus.IN_PROGRESS, ETaskStatus.CANCELLED],
      [ETaskStatus.FINISHED]: [ETaskStatus.IN_PROGRESS],
      [ETaskStatus.CANCELLED]: [],
    };

    const allowedStatuses = statusFlow[current] ?? [];

    if (!allowedStatuses.includes(next)) {
      throw new BusinessException(
        '4004',
        `Cannot change task status from ${current} to ${next}`,
      );
    }
  }

  private async resumeTaskAfterAdditionalProblem(
    task: {
      taskNo: string;
      status?: ETaskStatus;
      blockedReason?: ETaskBlockedReason;
      additionalProblems?: Array<{ status: EAdditionalProblemStatus }>;
    },
    user: AuthUser,
    session: ClientSession,
  ) {
    const hasPendingProblem = task.additionalProblems?.some(
      (problem) => problem.status === EAdditionalProblemStatus.PENDING,
    );
    if (
      task.status !== ETaskStatus.PAUSED ||
      task.blockedReason !== ETaskBlockedReason.WAITING_APPROVAL ||
      hasPendingProblem
    ) {
      return;
    }
    const resumedTask = await this.taskRepository.updateTask(
      task.taskNo,
      { status: ETaskStatus.IN_PROGRESS },
      user,
      session,
      true,
    );
    if (!resumedTask) {
      throw new BusinessException(
        '5003',
        'Failed to resume task after additional problem review',
      );
    }
  }

  private async resumeActiveReworkStatus(
    workOrderNo: string,
    currentStatus: EWorkOrderStatus,
    user: AuthUser,
    session: ClientSession,
  ) {
    if (currentStatus !== EWorkOrderStatus.REWORK) return;
    const resumeStatus = await this.getAdditionalProblemResumeStatus(
      workOrderNo,
      session,
    );
    if (resumeStatus === EWorkOrderStatus.IN_PROGRESS) {
      await this.workOrderService.updateStatus(
        workOrderNo,
        EWorkOrderStatus.IN_PROGRESS,
        user,
        session,
      );
    }
  }

  private ensureRepairApprover(user: AuthUser): void {
    if (user.role !== EUserRole.Admin && user.role !== EUserRole.Manager) {
      throw new BusinessException(
        '4030',
        'Admin or manager approval is required',
      );
    }
  }

  /** Owner decision D13: SO may also decide on additional problems. */
  private ensureAdditionalProblemApprover(user: AuthUser): void {
    if (ADDITIONAL_PROBLEM_APPROVER_ROLES.has(user.role)) return;
    throw new BusinessException(
      '4030',
      'System owner, admin or manager approval is required',
    );
  }

  private ensureAssignedMechanic(
    task: { mechanics?: Array<{ mechanicId?: unknown }> },
    user: AuthUser,
  ): void {
    const userId = String(
      (user as AuthUser & { _id?: unknown })._id ?? user.id,
    );
    if (
      !task.mechanics?.some(
        (mechanic) => String(mechanic.mechanicId) === userId,
      )
    ) {
      throw new BusinessException(
        '4030',
        'Task is not assigned to this mechanic',
      );
    }
  }

  private async finishTask(taskNo: string, user: AuthUser) {
    const task = await this.getTaskByNo(taskNo);
    const finishedAt = new Date();
    const updatePayload = {
      status: ETaskStatus.FINISHED,
      progress: 100,
      finishedAt,
      blockedReason: undefined,
    };
    const result =
      task.status === ETaskStatus.QUALITY_CHECK
        ? await this.taskRepository.updateTaskWithQcReview(
            taskNo,
            ETaskStatus.QUALITY_CHECK,
            updatePayload,
            [
              ...this.legacyQcReviews(task.remark),
              {
                result: ETaskQcResult.PASS,
                reviewedBy: user.publicId,
                reviewedAt: finishedAt,
              },
            ],
            this.removeQcFailureReasons(task.remark),
            user,
          )
        : await this.taskRepository.updateTask(
            taskNo,
            updatePayload,
            user,
            undefined,
            true,
          );
    if (!result) {
      throw new BusinessException('5003', 'Failed to update task status');
    }

    await this.checkAllTasksFinished(task.workOrderNo, user);
    await this.checkAllQcDecisionsResolved(task.workOrderNo, user);
    return result;
  }

  private latestQcFailureReason(remark?: string): string | undefined {
    const reasons = (remark ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith('QC ไม่ผ่าน:'))
      .map((line) => line.slice('QC ไม่ผ่าน:'.length).trim())
      .filter(Boolean);
    return reasons.at(-1);
  }

  private legacyQcReviews(remark?: string): ITaskQcReview[] {
    return (remark ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith('QC ไม่ผ่าน:'))
      .map((line) => line.slice('QC ไม่ผ่าน:'.length).trim())
      .filter(Boolean)
      .map((reason) => ({
        result: ETaskQcResult.FAIL,
        reason,
        source: ETaskQcReviewSource.LEGACY_REMARK,
      }));
  }

  private removeQcFailureReasons(remark?: string): string | undefined {
    const remainingLines = (remark ?? '')
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('QC ไม่ผ่าน:'));
    return remainingLines.join('\n').trim() || undefined;
  }

  private async getAdditionalProblemResumeStatus(
    workOrderNo: string,
    session: ClientSession,
  ): Promise<EWorkOrderStatus> {
    const tasks = await this.taskRepository.getByWorkOrderNo(
      workOrderNo,
      session,
    );
    const hasQcAwaitingDecision = tasks.some(
      (task) =>
        task.taskType !== ETaskType.GROUP &&
        task.status === ETaskStatus.QUALITY_CHECK,
    );
    return hasQcAwaitingDecision
      ? EWorkOrderStatus.REWORK
      : EWorkOrderStatus.IN_PROGRESS;
  }

  private async checkAllTasksFinished(workOrderNo: string, user: AuthUser) {
    if (await this.taskRepository.hasPendingAdditionalProblems(workOrderNo))
      return;
    const tasks = await this.taskRepository.getByWorkOrderNo(workOrderNo);

    if (!tasks.length) {
      return;
    }
    const requiredExecutionTasks = getActiveRequiredExecutionTasks(tasks);

    if (!requiredExecutionTasks.length) return;

    const allFinished = requiredExecutionTasks.every(
      (task) => task.status === ETaskStatus.FINISHED,
    );

    if (!allFinished) {
      return;
    }

    await this.workOrderService.updateStatus(
      workOrderNo,
      EWorkOrderStatus.WAITING_QC,
      user,
    );
  }

  private async checkAllTasksSubmittedForQc(
    workOrderNo: string,
    user: AuthUser,
  ) {
    if (await this.taskRepository.hasPendingAdditionalProblems(workOrderNo))
      return;
    const tasks = await this.taskRepository.getByWorkOrderNo(workOrderNo);
    if (!tasks.length) return;

    const requiredExecutionTasks = getActiveRequiredExecutionTasks(tasks);
    if (!requiredExecutionTasks.length) return;

    const allSubmitted = requiredExecutionTasks.every(
      (task) =>
        task.status === ETaskStatus.QUALITY_CHECK ||
        task.status === ETaskStatus.FINISHED,
    );
    if (!allSubmitted) return;

    const workOrder = await this.workOrderService.getWorkOrderByNo(workOrderNo);
    if (
      workOrder.status !== EWorkOrderStatus.IN_PROGRESS &&
      workOrder.status !== EWorkOrderStatus.WAITING_QC
    ) {
      return;
    }

    await this.workOrderService.updateStatus(
      workOrderNo,
      EWorkOrderStatus.WAITING_QC,
      user,
    );
  }

  private async checkAllQcDecisionsResolved(
    workOrderNo: string,
    user: AuthUser,
  ) {
    const tasks = await this.taskRepository.getByWorkOrderNo(workOrderNo);
    const activeExecutionTasks = tasks.filter(
      (task) =>
        task.taskType !== ETaskType.GROUP &&
        task.status !== ETaskStatus.CANCELLED,
    );
    if (!activeExecutionTasks.length) return;

    const hasPendingQcDecision = activeExecutionTasks.some(
      (task) => task.status === ETaskStatus.QUALITY_CHECK,
    );
    const hasWorkToContinue = activeExecutionTasks.some(
      (task) => task.status === ETaskStatus.IN_PROGRESS,
    );
    if (hasPendingQcDecision || !hasWorkToContinue) return;

    const workOrder = await this.workOrderService.getWorkOrderByNo(workOrderNo);
    if (workOrder.status !== EWorkOrderStatus.REWORK) return;

    await this.workOrderService.updateStatus(
      workOrderNo,
      EWorkOrderStatus.IN_PROGRESS,
      user,
    );
  }

  private syncStatusMetaData(status: ETaskStatus) {
    const now = new Date();

    switch (status) {
      case ETaskStatus.ASSIGNED:
        return {
          assignedAt: now,
        };

      case ETaskStatus.IN_PROGRESS:
        return {
          startedAt: now,
        };

      case ETaskStatus.PAUSED:
        return {
          pausedAt: now,
        };

      case ETaskStatus.QUALITY_CHECK:
        return {};

      default:
        return {};
    }
  }

  private async validateParentTask(
    workOrderNo: string,
    parentTaskNo?: string | null,
    currentTaskNo?: string,
  ) {
    if (!parentTaskNo) return;
    if (parentTaskNo === currentTaskNo) {
      throw new BusinessException('4001', 'Task cannot be its own parent');
    }

    const parent = await this.getTaskByNo(parentTaskNo);
    if (
      parent.workOrderNo !== workOrderNo ||
      parent.taskType !== ETaskType.GROUP
    ) {
      throw new BusinessException(
        '4001',
        'Parent task must be a group in the same Work Order',
      );
    }
  }

  private async validateDependencies(
    workOrderNo: string,
    dependsOn?: string[],
    currentTaskNo?: string,
  ) {
    if (!dependsOn?.length) return;

    const uniqueTaskNos = [...new Set(dependsOn)];
    for (const dependencyTaskNo of uniqueTaskNos) {
      if (dependencyTaskNo === currentTaskNo) {
        throw new BusinessException('4001', 'Task cannot depend on itself');
      }

      const dependency = await this.getTaskByNo(dependencyTaskNo);
      if (dependency.workOrderNo !== workOrderNo) {
        throw new BusinessException(
          '4001',
          'Task dependencies must belong to the same Work Order',
        );
      }
    }
  }
}
