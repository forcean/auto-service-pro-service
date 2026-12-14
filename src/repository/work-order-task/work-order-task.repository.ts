import { Injectable } from '@nestjs/common';
import { ClientSession, FilterQuery, Model, Types } from 'mongoose';
import { InjectModel } from '@nestjs/mongoose';

import { AuthUser } from 'src/types/user.type';
import { EWorkOrderStatus } from 'src/routes/work-order/enums/work-order.enum';
import {
  CreateWorkOrderDto,
  GetWorkOrdersWithPaginationDto,
  UpdateWorkOrderDto,
} from 'src/routes/work-order/dtos/work-order.dto';
import { SortCriterial } from 'src/common/pipes/parse-sort.pipe';
import { IWorkOrderRecord } from 'src/routes/work-order/interfaces/work-order-record.interface';
import {
  WorkOrderTaskDocument,
  WorkOrderTaskEntity,
} from './work-order-task.schema';
import {
  getWorkOrderTasksWithPaginationDto,
  MyAssignmentsQueryDto,
  UpdateWorkOrderTaskDto,
} from 'src/routes/task/dtos/task.dto';
import { ETaskStatus, ETaskType } from 'src/routes/task/enums/task.enum';
import { EAdditionalProblemStatus } from 'src/routes/task/enums/task.enum';
import {
  ITaskAssignmentHistoryEntry,
  ITaskQcReview,
} from 'src/routes/task/interfaces/task.interface';
import {
  ICreateTaskRequest,
  IUpdateTaskRequest,
} from 'src/routes/task/interfaces/task.interface';
import { searchRegExp } from 'src/common/utils/regex.util';

@Injectable()
export class WorkOrderTaskRepository {
  constructor(
    @InjectModel(WorkOrderTaskEntity.name, 'autoservice')
    private readonly model: Model<WorkOrderTaskDocument>,
  ) {}

  async createTask(
    payload: ICreateTaskRequest,
    user: AuthUser,
    session?: ClientSession,
  ) {
    const [task] = await this.model.create(
      [
        {
          ...payload,
          assignmentHistory: payload.mechanics?.length
            ? [
                {
                  previousMechanics: [],
                  nextMechanics: payload.mechanics,
                  changedBy: user.publicId,
                  changedAt: new Date(),
                },
              ]
            : [],
          createdBy: user.publicId,
        },
      ],
      {
        session,
      },
    );

    return task;
  }

  async getById(id: string) {
    return this.model
      .findOne({
        _id: id,
        isDeleted: false,
      })
      .populate('workOrderId')
      .lean();
  }

  async getByTaskNo(taskNo: string, session?: ClientSession) {
    return this.model
      .findOne({
        taskNo,

        isDeleted: false,
      })
      .session(session ?? null);
  }

  async getByWorkOrderNo(workOrderNo: string, session?: ClientSession) {
    return this.model
      .find({
        workOrderNo,
        isDeleted: false,
      })
      .select('status progress estimateMinute taskType isRequired parentTaskNo')
      .session(session ?? null)
      .lean();
  }

  /** Tasks of several work orders in one query, for list pages (F-058). */
  async getByWorkOrderNos(workOrderNos: readonly string[]) {
    if (!workOrderNos.length) {
      return [];
    }
    return this.model
      .find({
        workOrderNo: { $in: [...workOrderNos] },
        isDeleted: false,
      })
      .select(
        'workOrderNo status progress estimateMinute taskType isRequired parentTaskNo',
      )
      .lean();
  }

  async findPendingAdditionalProblem(
    workOrderNo: string,
    problemId: string,
    session?: ClientSession,
  ) {
    return this.model
      .findOne({
        workOrderNo,
        isDeleted: false,
        additionalProblems: {
          $elemMatch: {
            _id: new Types.ObjectId(problemId),
            status: EAdditionalProblemStatus.PENDING,
          },
        },
      })
      .select('additionalProblems')
      .session(session ?? null)
      .lean();
  }

  async getServiceHistoryTasksByWorkOrderNos(
    workOrderNos: string[],
    session?: ClientSession,
  ) {
    if (!workOrderNos.length) return [];
    return this.model
      .find({
        workOrderNo: { $in: workOrderNos },
        isDeleted: false,
        status: ETaskStatus.FINISHED,
        taskType: { $ne: ETaskType.GROUP },
      })
      .select('workOrderNo title mechanics status taskType')
      .session(session ?? null)
      .lean();
  }

  async exists(taskNo: string) {
    return this.model.exists({
      taskNo,

      isDeleted: false,
    });
  }

  async updateTask(
    taskNo: string,
    payload: IUpdateTaskRequest,
    user: AuthUser,
    session?: ClientSession,
    clearBlockedReason = false,
    assignmentChange?: ITaskAssignmentHistoryEntry,
  ) {
    const setPayload = {
      ...payload,
      updatedBy: user.publicId,
    };
    if (clearBlockedReason) delete setPayload.blockedReason;

    const update: Record<string, unknown> = {
      $set: setPayload,
      ...(clearBlockedReason ? { $unset: { blockedReason: 1 } } : {}),
      ...(assignmentChange
        ? { $push: { assignmentHistory: assignmentChange } }
        : {}),
    };
    return this.model.findOneAndUpdate(
      {
        taskNo,
        isDeleted: false,
      },
      update,
      {
        new: true,
        session,
      },
    );
  }

  async updateTaskWithQcReview(
    taskNo: string,
    expectedStatus: ETaskStatus,
    payload: IUpdateTaskRequest,
    qcReviews: ITaskQcReview[],
    cleanRemark: string | undefined,
    user: AuthUser,
    session?: ClientSession,
  ) {
    const taskPayload = { ...payload };
    delete taskPayload.remark;
    delete taskPayload.blockedReason;
    const setPayload = {
      ...taskPayload,
      updatedBy: user.publicId,
      ...(cleanRemark ? { remark: cleanRemark } : {}),
    };
    const update = {
      $set: setPayload,
      $push: { qcHistory: { $each: qcReviews } },
      $unset: {
        blockedReason: 1,
        ...(cleanRemark ? {} : { remark: 1 }),
      },
    };

    return this.model.findOneAndUpdate(
      { taskNo, isDeleted: false, status: expectedStatus },
      update,
      { new: true, runValidators: true, session },
    );
  }

  async addProblem(taskNo: string, problem: any, session?: ClientSession) {
    return this.model.findOneAndUpdate(
      {
        taskNo,
        isDeleted: false,
      },
      {
        $push: {
          additionalProblems: problem,
        },
      },
      {
        new: true,
        session,
      },
    );
  }

  async hasPendingAdditionalProblems(
    workOrderNo: string,
    session?: ClientSession,
  ) {
    return Boolean(
      await this.model
        .exists({
          workOrderNo,
          isDeleted: false,
          'additionalProblems.status': EAdditionalProblemStatus.PENDING,
        })
        .session(session ?? null),
    );
  }

  async approveProblem(
    taskNo: string,
    problemId: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model.findOneAndUpdate(
      {
        taskNo,
        isDeleted: false,
        additionalProblems: {
          $elemMatch: {
            _id: new Types.ObjectId(problemId),
            status: EAdditionalProblemStatus.PENDING,
          },
        },
      },
      {
        $set: {
          'additionalProblems.$.status': EAdditionalProblemStatus.APPROVED,
          'additionalProblems.$.approvedBy': user.publicId,
          'additionalProblems.$.approvedAt': new Date(),
        },
      },
      { new: true, session },
    );
  }

  async rejectProblem(
    taskNo: string,
    problemId: string,
    reason: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model.findOneAndUpdate(
      {
        taskNo,
        isDeleted: false,
        additionalProblems: {
          $elemMatch: {
            _id: new Types.ObjectId(problemId),
            status: EAdditionalProblemStatus.PENDING,
          },
        },
      },
      {
        $set: {
          'additionalProblems.$.status': EAdditionalProblemStatus.REJECTED,
          'additionalProblems.$.rejectedBy': user.publicId,
          'additionalProblems.$.rejectedAt': new Date(),
          'additionalProblems.$.rejectedReason': reason,
        },
      },
      { new: true, session },
    );
  }

  async softDelete(taskNo: string, user: AuthUser) {
    return this.model.findOneAndUpdate(
      {
        taskNo,
        isDeleted: false,
      },
      {
        isDeleted: true,
        updatedBy: user.publicId,
      },
      {
        new: true,
      },
    );
  }

  async getAssignedWorkOrderNos(userId: string): Promise<string[]> {
    const mechanicIds = Types.ObjectId.isValid(userId)
      ? [userId, new Types.ObjectId(userId)]
      : [userId];
    return this.model.distinct('workOrderNo', {
      isDeleted: false,
      taskType: { $ne: ETaskType.GROUP },
      'mechanics.mechanicId': { $in: mechanicIds },
    });
  }

  async findMyAssignmentsPaginated(
    pagination: { page: number; limit: number; skip: number },
    query: MyAssignmentsQueryDto,
    userId: string,
  ) {
    // Older task records stored mechanicId as a string while the current
    // schema stores it as an ObjectId. Match both representations so an
    // existing assignment is never hidden from its mechanic.
    const mechanicIds = Types.ObjectId.isValid(userId)
      ? [userId, new Types.ObjectId(userId)]
      : [userId];
    const filter: FilterQuery<WorkOrderTaskEntity> = {
      isDeleted: false,
      taskType: { $ne: ETaskType.GROUP },
      'mechanics.mechanicId': { $in: mechanicIds },
      status: query.status
        ? query.status
        : { $nin: [ETaskStatus.FINISHED, ETaskStatus.CANCELLED] },
    };

    if (query.priority) filter.priority = query.priority;
    if (query.keyword?.trim()) {
      const keyword = searchRegExp(query.keyword);
      filter.$or = [
        { taskNo: keyword },
        { workOrderNo: keyword },
        { title: keyword },
        { description: keyword },
      ];
    }

    const { startOfToday, startOfTomorrow } = this.getBangkokDayBoundaries();
    switch (query.schedule) {
      case 'OVERDUE':
        filter.plannedFinishDate = { $lt: startOfToday };
        break;
      case 'TODAY':
        filter.plannedFinishDate = {
          $gte: startOfToday,
          $lt: startOfTomorrow,
        };
        break;
      case 'UPCOMING':
        filter.plannedFinishDate = { $gte: startOfTomorrow };
        break;
      case 'UNSCHEDULED':
        filter.plannedFinishDate = { $exists: false };
        break;
    }

    const basePipeline = [
      { $match: filter },
      {
        $lookup: {
          from: 'work_orders',
          localField: 'workOrderNo',
          foreignField: 'workOrderNo',
          as: 'workOrder',
        },
      },
      { $unwind: '$workOrder' },
      { $match: { 'workOrder.isDeleted': false } },
      {
        $addFields: {
          priorityRank: {
            $switch: {
              branches: [
                { case: { $eq: ['$priority', 'URGENT'] }, then: 0 },
                { case: { $eq: ['$priority', 'HIGH'] }, then: 1 },
                { case: { $eq: ['$priority', 'NORMAL'] }, then: 2 },
              ],
              default: 3,
            },
          },
          scheduleAt: { $ifNull: ['$plannedFinishDate', '$plannedStartDate'] },
          scheduleMissing: {
            $cond: [{ $ifNull: ['$plannedFinishDate', false] }, 0, 1],
          },
        },
      },
    ];
    const [result] = await this.model.aggregate<{
      data: any[];
      total: Array<{ count: number }>;
    }>([
      ...basePipeline,
      {
        $facet: {
          data: [
            {
              $sort: {
                priorityRank: 1,
                scheduleMissing: 1,
                scheduleAt: 1,
                createdAt: -1,
              },
            },
            { $skip: pagination.skip },
            { $limit: pagination.limit },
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
              $project: {
                _id: 1,
                taskNo: 1,
                workOrderNo: 1,
                title: 1,
                description: 1,
                priority: 1,
                status: 1,
                taskType: 1,
                parentTaskNo: 1,
                isRequired: 1,
                blockedReason: 1,
                estimateMinute: 1,
                actualMinute: 1,
                progress: 1,
                isRework: 1,
                mechanics: 1,
                remark: 1,
                plannedStartDate: 1,
                plannedFinishDate: 1,
                startedAt: 1,
                finishedAt: 1,
                createdAt: 1,
                updatedAt: 1,
                workOrder: {
                  workOrderNo: '$workOrder.workOrderNo',
                  status: '$workOrder.status',
                  expectedFinishDate: '$workOrder.expectedFinishDate',
                  checkInDate: '$workOrder.checkInDate',
                  vehicle: {
                    licensePlate: '$vehicle.licensePlate',
                    province: '$vehicle.province',
                    firstname: '$vehicle.firstname',
                    lastname: '$vehicle.lastname',
                    billingName: '$vehicle.billingName',
                    phoneNumber: '$vehicle.phoneNumber',
                    brand: '$vehicle.vehicle.brand',
                    model: '$vehicle.vehicle.model',
                  },
                },
              },
            },
          ],
          total: [{ $count: 'count' }],
        },
      },
    ]);

    const total = result?.total?.[0]?.count ?? 0;
    return {
      page: pagination.page,
      limit: pagination.limit,
      total,
      totalPages: Math.ceil(total / pagination.limit),
      data: result?.data ?? [],
    };
  }

  async findAllWithPaginated(
    pagination: {
      page: number;
      limit: number;
      skip: number;
    },

    query: getWorkOrderTasksWithPaginationDto,

    sortBy: SortCriterial,
    mechanicId?: string,
  ) {
    const { page, limit, skip } = pagination;
    const filter: FilterQuery<WorkOrderTaskEntity> = { isDeleted: false };

    if (mechanicId) {
      const mechanicIds = Types.ObjectId.isValid(mechanicId)
        ? [mechanicId, new Types.ObjectId(mechanicId)]
        : [mechanicId];
      filter['mechanics.mechanicId'] = { $in: mechanicIds };
    }

    if (query.workOrderNo) {
      filter.workOrderNo = query.workOrderNo;
    }

    if (query.status) {
      filter.status = query.status;
    }

    if (query.taskNo) {
      filter.taskNo = query.taskNo;
    }

    const [data, total] = await Promise.all([
      this.model
        .find(filter)
        .sort(
          sortBy ?? {
            createdAt: 'desc',
          },
        )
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
      data,
    };
  }

  async findPendingAdditionalProblems(pagination: {
    page: number;
    limit: number;
    skip: number;
  }) {
    const [result] = await this.model
      .aggregate([
        {
          $match: {
            isDeleted: false,
            'additionalProblems.status': EAdditionalProblemStatus.PENDING,
          },
        },
        { $unwind: '$additionalProblems' },
        {
          $match: {
            'additionalProblems.status': EAdditionalProblemStatus.PENDING,
          },
        },
        { $sort: { 'additionalProblems.createdAt': -1, _id: 1 } },
        {
          $facet: {
            data: [
              { $skip: pagination.skip },
              { $limit: pagination.limit },
              {
                $project: {
                  _id: 0,
                  problemId: { $toString: '$additionalProblems._id' },
                  workOrderNo: 1,
                  taskNo: 1,
                  title: 1,
                  taskStatus: '$status',
                  description: '$additionalProblems.description',
                  reportedBy: '$additionalProblems.createdBy',
                  reportedAt: '$additionalProblems.createdAt',
                },
              },
            ],
            total: [{ $count: 'count' }],
          },
        },
      ])
      .exec();

    const total = result?.total?.[0]?.count ?? 0;
    return {
      page: pagination.page,
      limit: pagination.limit,
      total,
      totalPages: Math.ceil(total / pagination.limit),
      data: result?.data ?? [],
    };
  }

  private getBangkokDayBoundaries() {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((item) => item.type === type)?.value ?? '';
    const startOfToday = new Date(
      `${part('year')}-${part('month')}-${part('day')}T00:00:00.000+07:00`,
    );
    const startOfTomorrow = new Date(startOfToday);
    startOfTomorrow.setUTCDate(startOfTomorrow.getUTCDate() + 1);
    return { startOfToday, startOfTomorrow };
  }
}
