/// <reference types="jest" />

import { ETaskStatus, ETaskType } from 'src/routes/task/enums/task.enum';
import { calculateWorkOrderProgress } from 'src/routes/work-order/utils/work-order-progress.util';

describe('calculateWorkOrderProgress', () => {
  it('calculates weighted progress and ignores cancelled tasks', () => {
    expect(
      calculateWorkOrderProgress([
        { status: ETaskStatus.IN_PROGRESS, progress: 50, estimateMinute: 30 },
        { status: ETaskStatus.FINISHED, progress: 100, estimateMinute: 60 },
        { status: ETaskStatus.CANCELLED, progress: 100, estimateMinute: 90 },
      ]),
    ).toEqual({
      progress: 83.33,
      totalTasks: 3,
      completedTasks: 1,
      cancelledTasks: 1,
    });
  });

  it('uses an unweighted average when tasks have no estimate', () => {
    expect(
      calculateWorkOrderProgress([
        { status: ETaskStatus.WAITING, progress: 20 },
        { status: ETaskStatus.IN_PROGRESS, progress: 40 },
      ]).progress,
    ).toBe(30);
  });

  it('includes tasks without estimates when progress is weighted', () => {
    expect(
      calculateWorkOrderProgress([
        { status: ETaskStatus.IN_PROGRESS, progress: 50, estimateMinute: 30 },
        { status: ETaskStatus.FINISHED, progress: 100 },
      ]).progress,
    ).toBe(75);
  });

  it('returns zero when there are no active tasks', () => {
    expect(
      calculateWorkOrderProgress([
        { status: ETaskStatus.CANCELLED, progress: 100 },
      ]).progress,
    ).toBe(0);
  });

  it('excludes group and optional tasks from operational progress', () => {
    expect(
      calculateWorkOrderProgress([
        { taskType: ETaskType.GROUP, status: ETaskStatus.WAITING, progress: 0 },
        {
          taskType: ETaskType.EXECUTION,
          status: ETaskStatus.FINISHED,
          progress: 100,
          estimateMinute: 30,
        },
        {
          taskType: ETaskType.EXECUTION,
          status: ETaskStatus.WAITING,
          progress: 0,
          estimateMinute: 30,
          isRequired: false,
        },
      ]),
    ).toEqual({
      progress: 100,
      totalTasks: 1,
      completedTasks: 1,
      cancelledTasks: 0,
    });
  });
});
