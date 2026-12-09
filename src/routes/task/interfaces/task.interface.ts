import {
  EAdditionalProblemStatus,
  ETaskBlockedReason,
  ETaskPriority,
  ETaskQcResult,
  ETaskQcReviewSource,
  ETaskStatus,
  ETaskType,
} from '../enums/task.enum';

export interface IAdditionalProblem {
  _id: string;
  description: string;
  createdBy: string;
  status: EAdditionalProblemStatus;
  approvedBy?: string;
  approvedAt?: Date;
}

export interface ITaskQcReview {
  result: ETaskQcResult;
  reason?: string;
  reviewedBy?: string;
  reviewedAt?: Date;
  source?: ETaskQcReviewSource;
}

export interface ITaskAssignmentHistoryEntry {
  previousMechanics: IMechanicsItems[];
  nextMechanics: IMechanicsItems[];
  changedBy: string;
  changedAt: Date;
  handoffNote?: string;
}

export interface ICreateTaskRequest {
  workOrderNo: string;
  taskNo: string;
  title: string;
  description?: string;
  priority?: ETaskPriority;
  status?: ETaskStatus;
  taskType?: ETaskType;
  parentTaskNo?: string | null;
  isRequired?: boolean;
  dependsOn?: string[];
  sortOrder?: number;
  estimateMinute?: number;
  actualMinute?: number;
  plannedStartDate?: Date;
  plannedFinishDate?: Date;
  mechanics: IMechanicsItems[];
  remark?: string;
  isRework?: boolean;
}

export interface IMechanicsItems {
  mechanicId: string;
  mechanicName?: string;
}

export interface IUpdateTaskRequest {
  title?: string;
  description?: string;
  priority?: ETaskPriority;
  status?: ETaskStatus;
  parentTaskNo?: string | null;
  isRequired?: boolean;
  blockedReason?: ETaskBlockedReason;
  dependsOn?: string[];
  sortOrder?: number;
  estimateMinute?: number;
  actualMinute?: number;
  plannedStartDate?: Date;
  plannedFinishDate?: Date;
  startAt?: Date;
  finishedAt?: Date | null;
  pausedAt?: Date;
  progress?: number;
  mechanics?: IMechanicsItems[];
  handoffNote?: string;
  remark?: string;
}
