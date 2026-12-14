import {
  ETaskBlockedReason,
  ETaskStatus,
  ETaskType,
} from 'src/routes/task/enums/task.enum';
import { EWorkOrderStatus } from 'src/routes/work-order/enums/work-order.enum';
import { TaskService } from 'src/routes/task/services/task.service';

describe('TaskService repair lifecycle', () => {
  const user = { id: 'staff-id', publicId: 'staff-1', role: 'ADM' } as any;
  const unusedConnection = { startSession: jest.fn() } as any;

  it('creates another task without repeating the work-order IN_PROGRESS transition', async () => {
    const taskRepository = {
      createTask: jest.fn().mockResolvedValue({ taskNo: 'WO2026000001-T002' }),
    };
    const workOrderService = {
      getWorkOrderByNo: jest.fn().mockResolvedValue({
        workOrderNo: 'WO2026000001',
        status: EWorkOrderStatus.IN_PROGRESS,
      }),
      updateStatus: jest.fn(),
    };
    const service = new TaskService(
      taskRepository as any,
      {} as any,
      workOrderService as any,
      {
        generateTaskNo: jest.fn().mockResolvedValue('WO2026000001-T002'),
      } as any,
      unusedConnection,
    );

    await service.createTask(
      {
        workOrderNo: 'WO2026000001',
        title: 'Replace brake pad',
        taskType: ETaskType.EXECUTION,
      } as any,
      user,
    );

    expect(taskRepository.createTask).toHaveBeenCalled();
    expect(workOrderService.updateStatus).not.toHaveBeenCalled();
  });

  it('keeps the work order waiting for assignment until a task starts', async () => {
    const taskRepository = {
      createTask: jest.fn().mockResolvedValue({ taskNo: 'WO2026000001-T001' }),
    };
    const workOrderService = {
      getWorkOrderByNo: jest.fn().mockResolvedValue({
        workOrderNo: 'WO2026000001',
        status: EWorkOrderStatus.WAITING_ASSIGNMENT,
      }),
      updateStatus: jest.fn(),
    };
    const service = new TaskService(
      taskRepository as any,
      {} as any,
      workOrderService as any,
      {
        generateTaskNo: jest.fn().mockResolvedValue('WO2026000001-T001'),
      } as any,
      unusedConnection,
    );

    await service.createTask(
      { workOrderNo: 'WO2026000001', title: 'Inspect suspension' } as any,
      user,
    );

    expect(workOrderService.updateStatus).not.toHaveBeenCalled();
  });

  it('moves the work order to repair only when an assigned task starts', async () => {
    const taskRepository = {
      getByTaskNo: jest.fn().mockResolvedValue({
        taskNo: 'WO2026000001-T001',
        workOrderNo: 'WO2026000001',
        taskType: ETaskType.EXECUTION,
        status: ETaskStatus.ASSIGNED,
        mechanics: [{ mechanicId: 'mechanic-id' }],
      }),
      updateTask: jest.fn().mockResolvedValue({ taskNo: 'WO2026000001-T001' }),
    };
    const workOrderService = {
      getWorkOrderByNo: jest.fn().mockResolvedValue({
        workOrderNo: 'WO2026000001',
        status: EWorkOrderStatus.WAITING_ASSIGNMENT,
      }),
      updateStatus: jest.fn().mockResolvedValue({}),
    };
    const service = new TaskService(
      taskRepository as any,
      {} as any,
      workOrderService as any,
      {} as any,
      unusedConnection,
    );

    await service.updateStatus(
      'WO2026000001-T001',
      ETaskStatus.IN_PROGRESS,
      user,
    );

    expect(workOrderService.updateStatus).toHaveBeenCalledWith(
      'WO2026000001',
      EWorkOrderStatus.IN_PROGRESS,
      user,
    );
  });

  it('requires an assigned mechanic before a waiting task can be assigned', async () => {
    const taskRepository = {
      getByTaskNo: jest.fn().mockResolvedValue({
        taskNo: 'WO2026000001-T001',
        workOrderNo: 'WO2026000001',
        taskType: ETaskType.EXECUTION,
        status: ETaskStatus.WAITING,
        mechanics: [],
      }),
      updateTask: jest.fn(),
    };
    const workOrderService = {
      getWorkOrderByNo: jest.fn().mockResolvedValue({
        workOrderNo: 'WO2026000001',
        status: EWorkOrderStatus.IN_PROGRESS,
      }),
    };
    const service = new TaskService(
      taskRepository as any,
      {} as any,
      workOrderService as any,
      {} as any,
      unusedConnection,
    );

    await expect(
      service.updateStatus('WO2026000001-T001', ETaskStatus.ASSIGNED, user),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(taskRepository.updateTask).not.toHaveBeenCalled();
  });

  it('does not persist tasks after the repair has passed QC', async () => {
    const taskRepository = { createTask: jest.fn() };
    const workOrderService = {
      getWorkOrderByNo: jest.fn().mockResolvedValue({
        workOrderNo: 'WO2026000001',
        status: EWorkOrderStatus.READY_DELIVERY,
      }),
    };
    const service = new TaskService(
      taskRepository as any,
      {} as any,
      workOrderService as any,
      { generateTaskNo: jest.fn() } as any,
      unusedConnection,
    );

    await expect(
      service.createTask(
        { workOrderNo: 'WO2026000001', title: 'Late task' } as any,
        user,
      ),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(taskRepository.createTask).not.toHaveBeenCalled();
  });

  it('ignores cancelled required tasks and optional/group tasks when checking QC readiness', async () => {
    const taskRepository = {
      hasPendingAdditionalProblems: jest.fn().mockResolvedValue(false),
      getByWorkOrderNo: jest.fn().mockResolvedValue([
        {
          taskType: ETaskType.EXECUTION,
          isRequired: true,
          status: ETaskStatus.FINISHED,
        },
        {
          taskType: ETaskType.EXECUTION,
          isRequired: true,
          status: ETaskStatus.CANCELLED,
        },
        {
          taskType: ETaskType.EXECUTION,
          isRequired: false,
          status: ETaskStatus.WAITING,
        },
        {
          taskType: ETaskType.GROUP,
          isRequired: false,
          status: ETaskStatus.WAITING,
        },
      ]),
    };
    const workOrderService = { updateStatus: jest.fn() };
    const service = new TaskService(
      taskRepository as any,
      {} as any,
      workOrderService as any,
      {} as any,
      unusedConnection,
    );

    await (service as any).checkAllTasksFinished('WO2026000001', user);

    expect(workOrderService.updateStatus).toHaveBeenCalledWith(
      'WO2026000001',
      EWorkOrderStatus.WAITING_QC,
      user,
    );
  });

  it('records an additional problem and pauses only its task in one transaction', async () => {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const connection = { startSession: jest.fn().mockResolvedValue(session) };
    const task = {
      taskNo: 'WO2026000001-T001',
      workOrderNo: 'WO2026000001',
      status: ETaskStatus.IN_PROGRESS,
      additionalProblems: [],
    };
    const taskRepository = {
      getByTaskNo: jest.fn().mockResolvedValue(task),
      addProblem: jest
        .fn()
        .mockResolvedValue({ ...task, additionalProblems: ['saved'] }),
      updateTask: jest
        .fn()
        .mockResolvedValue({ ...task, status: ETaskStatus.PAUSED }),
      hasPendingAdditionalProblems: jest.fn().mockResolvedValue(false),
    };
    const workOrderService = {
      getWorkOrderByNo: jest.fn().mockResolvedValue({
        workOrderNo: 'WO2026000001',
        status: EWorkOrderStatus.IN_PROGRESS,
        currentQuotationId: 'original-quotation-id',
      }),
      updateStatus: jest.fn().mockResolvedValue({}),
    };
    const service = new TaskService(
      taskRepository as any,
      {} as any,
      workOrderService as any,
      {} as any,
      connection as any,
    );

    await service.reportAdditionalProblem(
      task.taskNo,
      { description: 'Additional charged repair' } as any,
      user,
    );

    expect(taskRepository.addProblem).toHaveBeenCalledWith(
      task.taskNo,
      expect.objectContaining({
        description: 'Additional charged repair',
        reportedAgainstQuotationId: 'original-quotation-id',
      }),
      session,
    );
    expect(taskRepository.updateTask).toHaveBeenCalledWith(
      task.taskNo,
      {
        status: ETaskStatus.PAUSED,
        blockedReason: ETaskBlockedReason.WAITING_APPROVAL,
      },
      user,
      session,
    );
    expect(workOrderService.updateStatus).not.toHaveBeenCalled();
    expect(session.endSession).toHaveBeenCalled();
  });

  it('blocks changes to the task with a pending problem but lets another task continue', async () => {
    const taskRepository = {
      getByTaskNo: jest.fn().mockResolvedValue({
        taskNo: 'WO2026000001-T001',
        workOrderNo: 'WO2026000001',
        status: ETaskStatus.PAUSED,
        additionalProblems: [{ status: 'PENDING' }],
      }),
      updateTask: jest.fn(),
    };
    const workOrderService = {
      getWorkOrderByNo: jest
        .fn()
        .mockResolvedValue({ status: EWorkOrderStatus.IN_PROGRESS }),
    };
    const service = new TaskService(
      taskRepository as any,
      {} as any,
      workOrderService as any,
      {} as any,
      unusedConnection,
    );

    await expect(
      service.updateStatus('WO2026000001-T001', ETaskStatus.IN_PROGRESS, user),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(taskRepository.updateTask).not.toHaveBeenCalled();

    taskRepository.getByTaskNo.mockResolvedValue({
      taskNo: 'WO2026000001-T002',
      workOrderNo: 'WO2026000001',
      status: ETaskStatus.IN_PROGRESS,
      additionalProblems: [],
    });
    taskRepository.updateTask.mockResolvedValue({
      taskNo: 'WO2026000001-T002',
    });
    await service.updateStatus('WO2026000001-T002', ETaskStatus.PAUSED, user);
    expect(taskRepository.updateTask).toHaveBeenCalledWith(
      'WO2026000001-T002',
      expect.objectContaining({ status: ETaskStatus.PAUSED }),
      user,
      undefined,
      false,
    );
  });

  it('does not start a second approval while another additional problem is pending', async () => {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const taskRepository = {
      getByTaskNo: jest.fn().mockResolvedValue({
        workOrderNo: 'WO2026000001',
        status: ETaskStatus.IN_PROGRESS,
        additionalProblems: [],
      }),
      hasPendingAdditionalProblems: jest.fn().mockResolvedValue(true),
      addProblem: jest.fn(),
    };
    const service = new TaskService(
      taskRepository as any,
      {} as any,
      {} as any,
      {} as any,
      { startSession: jest.fn().mockResolvedValue(session) } as any,
    );

    await expect(
      service.reportAdditionalProblem(
        'WO2026000001-T002',
        { description: 'Another repair' } as any,
        user,
      ),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(taskRepository.addProblem).not.toHaveBeenCalled();
  });

  it('creates rework and resumes the work order only after the additional quote is approved', async () => {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const connection = { startSession: jest.fn().mockResolvedValue(session) };
    const problemId = 'problem-id';
    const taskRepository = {
      getByTaskNo: jest.fn().mockResolvedValue({
        taskNo: 'WO2026000001-T001',
        workOrderNo: 'WO2026000001',
        status: ETaskStatus.PAUSED,
        blockedReason: ETaskBlockedReason.WAITING_APPROVAL,
        additionalProblems: [
          {
            _id: { toString: () => problemId },
            description: 'Additional repair',
            status: 'PENDING',
            createdAt: new Date('2026-01-01'),
            reportedAgainstQuotationId: 'original-quotation-id',
          },
        ],
      }),
      approveProblem: jest.fn().mockResolvedValue({
        taskNo: 'WO2026000001-T001',
        status: ETaskStatus.PAUSED,
        blockedReason: ETaskBlockedReason.WAITING_APPROVAL,
        additionalProblems: [{ status: 'APPROVED' }],
      }),
      updateTask: jest.fn().mockResolvedValue({
        taskNo: 'WO2026000001-T001',
        status: ETaskStatus.IN_PROGRESS,
      }),
      createTask: jest.fn().mockResolvedValue({ taskNo: 'WO2026000001-T002' }),
      hasPendingAdditionalProblems: jest.fn().mockResolvedValue(false),
      getByWorkOrderNo: jest
        .fn()
        .mockResolvedValue([
          { taskType: ETaskType.EXECUTION, status: ETaskStatus.QUALITY_CHECK },
        ]),
    };
    const quotationRepository = {
      getQuotationById: jest.fn().mockResolvedValue({
        status: 'APPROVED',
        isLatest: true,
        version: 2,
        createdAt: new Date('2026-01-02'),
        _id: { toString: () => 'quotation-id' },
        workOrderId: { _id: { toString: () => 'work-order-id' } },
      }),
    };
    const workOrderService = {
      getWorkOrderByNo: jest.fn().mockResolvedValue({
        _id: { toString: () => 'work-order-id' },
        workOrderNo: 'WO2026000001',
        status: EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL,
        currentQuotationId: 'quotation-id',
      }),
      updateStatus: jest.fn().mockResolvedValue({}),
    };
    const documentNoService = {
      generateTaskNo: jest.fn().mockResolvedValue('WO2026000001-T002'),
    };
    const service = new TaskService(
      taskRepository as any,
      quotationRepository as any,
      workOrderService as any,
      documentNoService as any,
      connection as any,
    );

    await service.approveAdditionalProblem(
      'WO2026000001-T001',
      problemId,
      { quotationId: 'quotation-id' } as any,
      user,
    );

    expect(taskRepository.approveProblem).toHaveBeenCalledWith(
      'WO2026000001-T001',
      problemId,
      user,
      session,
    );
    expect(taskRepository.updateTask).toHaveBeenCalledWith(
      'WO2026000001-T001',
      { status: ETaskStatus.IN_PROGRESS },
      user,
      session,
      true,
    );
    expect(taskRepository.createTask).toHaveBeenCalledWith(
      expect.objectContaining({ isRework: true, workOrderNo: 'WO2026000001' }),
      user,
      session,
    );
    expect(taskRepository.getByWorkOrderNo).toHaveBeenCalledWith(
      'WO2026000001',
      session,
    );
    expect(workOrderService.updateStatus).toHaveBeenCalledWith(
      'WO2026000001',
      EWorkOrderStatus.REWORK,
      user,
      session,
    );
  });

  it('does not approve an additional repair against the original approved quotation', async () => {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const taskRepository = {
      getByTaskNo: jest.fn().mockResolvedValue({
        workOrderNo: 'WO2026000001',
        additionalProblems: [
          {
            _id: { toString: () => 'problem-id' },
            status: 'PENDING',
            createdAt: new Date('2026-01-02'),
            reportedAgainstQuotationId: 'original-quotation-id',
          },
        ],
      }),
      approveProblem: jest.fn(),
    };
    const quotationRepository = {
      getQuotationById: jest.fn().mockResolvedValue({
        _id: { toString: () => 'original-quotation-id' },
        status: 'APPROVED',
        isLatest: true,
        version: 2,
        createdAt: new Date('2026-01-01'),
      }),
    };
    const service = new TaskService(
      taskRepository as any,
      quotationRepository as any,
      {} as any,
      {} as any,
      { startSession: jest.fn().mockResolvedValue(session) } as any,
    );

    await expect(
      service.approveAdditionalProblem(
        'WO2026000001-T001',
        'problem-id',
        { quotationId: 'original-quotation-id' } as any,
        user,
      ),
    ).rejects.toMatchObject({ resultCode: '4006' });
    expect(taskRepository.approveProblem).not.toHaveBeenCalled();
  });

  it('does not approve a quotation linked to a different additional problem', async () => {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const taskRepository = {
      getByTaskNo: jest.fn().mockResolvedValue({
        workOrderNo: 'WO2026000001',
        additionalProblems: [
          {
            _id: { toString: () => 'problem-id' },
            status: 'PENDING',
            createdAt: new Date('2026-01-01'),
            reportedAgainstQuotationId: 'original-quotation-id',
          },
        ],
      }),
      approveProblem: jest.fn(),
    };
    const quotationRepository = {
      getQuotationById: jest.fn().mockResolvedValue({
        _id: { toString: () => 'new-quotation-id' },
        status: 'APPROVED',
        isLatest: true,
        version: 2,
        createdAt: new Date('2026-01-02'),
        additionalProblemId: 'other-problem-id',
      }),
    };
    const service = new TaskService(
      taskRepository as any,
      quotationRepository as any,
      {} as any,
      {} as any,
      { startSession: jest.fn().mockResolvedValue(session) } as any,
    );

    await expect(
      service.approveAdditionalProblem(
        'WO2026000001-T001',
        'problem-id',
        { quotationId: 'new-quotation-id' } as any,
        user,
      ),
    ).rejects.toMatchObject({ resultCode: '4006' });
    expect(taskRepository.approveProblem).not.toHaveBeenCalled();
  });

  it('rejects the last additional problem and restores the original approved quotation', async () => {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const taskRepository = {
      getByTaskNo: jest.fn().mockResolvedValue({
        taskNo: 'WO2026000001-T001',
        workOrderNo: 'WO2026000001',
        status: ETaskStatus.PAUSED,
        blockedReason: ETaskBlockedReason.WAITING_APPROVAL,
        additionalProblems: [
          {
            _id: { toString: () => 'problem-id' },
            status: 'PENDING',
            reportedAgainstQuotationId: 'original-quotation-id',
          },
        ],
      }),
      rejectProblem: jest.fn().mockResolvedValue({
        taskNo: 'WO2026000001-T001',
        status: ETaskStatus.PAUSED,
        blockedReason: ETaskBlockedReason.WAITING_APPROVAL,
        additionalProblems: [{ status: 'REJECTED' }],
      }),
      updateTask: jest
        .fn()
        .mockResolvedValue({ status: ETaskStatus.IN_PROGRESS }),
      hasPendingAdditionalProblems: jest.fn().mockResolvedValue(false),
      getByWorkOrderNo: jest.fn().mockResolvedValue([]),
    };
    const quotationRepository = {
      getQuotationById: jest
        .fn()
        .mockImplementation(async (id: string) =>
          id === 'rejected-revision-id'
            ? { _id: { toString: () => id }, status: 'REJECTED', version: 2 }
            : { _id: { toString: () => id }, status: 'APPROVED', version: 1 },
        ),
      markOldVersion: jest.fn().mockResolvedValue({}),
      markLatestVersion: jest.fn().mockResolvedValue({}),
    };
    const workOrderService = {
      getWorkOrderByNo: jest.fn().mockResolvedValue({
        _id: { toString: () => 'work-order-id' },
        status: EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL,
        currentQuotationId: 'rejected-revision-id',
      }),
      updateCurrentQuotation: jest.fn().mockResolvedValue({}),
      updateStatus: jest.fn().mockResolvedValue({}),
    };
    const service = new TaskService(
      taskRepository as any,
      quotationRepository as any,
      workOrderService as any,
      {} as any,
      { startSession: jest.fn().mockResolvedValue(session) } as any,
    );

    await service.rejectAdditionalProblem(
      'WO2026000001-T001',
      'problem-id',
      { reason: 'Customer declined' } as any,
      user,
    );

    expect(taskRepository.updateTask).toHaveBeenCalledWith(
      'WO2026000001-T001',
      { status: ETaskStatus.IN_PROGRESS },
      user,
      session,
      true,
    );
    expect(quotationRepository.markOldVersion).toHaveBeenCalledWith(
      'rejected-revision-id',
      user,
      session,
    );
    expect(quotationRepository.markLatestVersion).toHaveBeenCalledWith(
      'original-quotation-id',
      user,
      session,
    );
    expect(workOrderService.updateCurrentQuotation).toHaveBeenCalledWith(
      'work-order-id',
      'original-quotation-id',
      user,
      session,
    );
    expect(workOrderService.updateStatus).toHaveBeenCalledWith(
      'WO2026000001',
      EWorkOrderStatus.IN_PROGRESS,
      user,
      session,
    );
  });

  it('does not duplicate a pending problem when the charged-part flow is retried', async () => {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const connection = { startSession: jest.fn().mockResolvedValue(session) };
    const description = 'Additional charged repair';
    const taskRepository = {
      getByTaskNo: jest.fn().mockResolvedValue({
        taskNo: 'WO2026000001-T001',
        workOrderNo: 'WO2026000001',
        status: ETaskStatus.IN_PROGRESS,
        additionalProblems: [{ description, status: 'PENDING' }],
      }),
      addProblem: jest.fn(),
      updateTask: jest.fn().mockResolvedValue({ status: ETaskStatus.PAUSED }),
    };
    const workOrderService = {
      getWorkOrderByNo: jest.fn().mockResolvedValue({
        workOrderNo: 'WO2026000001',
        status: EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL,
      }),
      updateStatus: jest.fn(),
    };
    const service = new TaskService(
      taskRepository as any,
      {} as any,
      workOrderService as any,
      {} as any,
      connection as any,
    );

    await service.reportAdditionalProblem(
      'WO2026000001-T001',
      { description } as any,
      user,
    );

    expect(taskRepository.addProblem).not.toHaveBeenCalled();
    expect(taskRepository.updateTask).toHaveBeenCalledWith(
      'WO2026000001-T001',
      {
        status: ETaskStatus.PAUSED,
        blockedReason: ETaskBlockedReason.WAITING_APPROVAL,
      },
      user,
      session,
    );
    expect(workOrderService.updateStatus).not.toHaveBeenCalled();
  });
});

describe('TaskService additional-problem approvers (D13)', () => {
  const stopAfterRoleCheck = new Error('role check passed');
  const build = () =>
    new TaskService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { startSession: jest.fn().mockRejectedValue(stopAfterRoleCheck) } as any,
    );

  it.each(['SO', 'ADM', 'MNG'])('lets %s decide on a problem', async (role) => {
    const service = build();

    await expect(
      service.approveAdditionalProblem(
        'T-1',
        'p-1',
        {} as any,
        {
          role,
        } as any,
      ),
    ).rejects.toBe(stopAfterRoleCheck);
    await expect(
      service.rejectAdditionalProblem(
        'T-1',
        'p-1',
        {} as any,
        {
          role,
        } as any,
      ),
    ).rejects.toBe(stopAfterRoleCheck);
  });

  it.each(['SAL', 'MEC', 'ACC'])('refuses %s', async (role) => {
    const service = build();

    await expect(
      service.approveAdditionalProblem(
        'T-1',
        'p-1',
        {} as any,
        {
          role,
        } as any,
      ),
    ).rejects.toMatchObject({ resultCode: '4030' });
  });

  it('keeps QC decisions with ADM and MNG', () => {
    const service = build() as any;

    expect(() => service.ensureRepairApprover({ role: 'SO' })).toThrow(
      expect.objectContaining({ resultCode: '4030' }),
    );
  });
});
