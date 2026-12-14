import { Inject, Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession, Connection, Types } from 'mongoose';

import { EUserRole } from 'src/common/dto/roles.enum';
import { EDocumentType } from 'src/common/enums/document-type.enum';
import {
  DEFAULT_WARRANTY_PERIOD_DAYS,
  WARRANTY_PERIOD_DAYS_OPTIONS,
} from 'src/common/constants/warranty-policy.constant';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { DocumentNoService } from 'src/common/services/document-no.service';
import { WarrantyClaimRepository } from 'src/repository/warranty-claim/warranty-claim.repository';
import { WarrantyClaimStatus } from 'src/repository/warranty-claim/warranty-claim.schema';
import { AuthUser } from 'src/types/user.type';
import { WorkOrderService } from 'src/routes/work-order/services/work-order.service';
import {
  ApproveWarrantyClaimDto,
  CreateWarrantyClaimDto,
  RejectWarrantyClaimDto,
} from '../dtos/warranty-claim.dto';

@Injectable()
export class WarrantyClaimService {
  constructor(
    @InjectConnection('autoservice')
    private readonly connection: Connection,
    @Inject(WarrantyClaimRepository)
    private readonly warrantyClaimRepository: WarrantyClaimRepository,
    @Inject(WorkOrderService)
    private readonly workOrderService: WorkOrderService,
    @Inject(DocumentNoService)
    private readonly documentNoService: DocumentNoService,
  ) {}

  async create(dto: CreateWarrantyClaimDto, user: AuthUser) {
    const original = await this.workOrderService.getWorkOrderByNo(
      dto.workOrderNo.trim(),
    );
    if (original.status !== 'COMPLETED') {
      throw new BusinessException(
        '4001',
        'Warranty claims can only be created from completed work orders',
      );
    }

    const warrantyDays = dto.warrantyDays ?? DEFAULT_WARRANTY_PERIOD_DAYS;
    if (
      !(WARRANTY_PERIOD_DAYS_OPTIONS as readonly number[]).includes(
        warrantyDays,
      )
    ) {
      throw new BusinessException(
        '4001',
        'Warranty period must be 30, 60, or 90 days',
      );
    }
    const warrantyStartAt = new Date(
      original.deliveredAt ?? original.checkInDate,
    );
    if (!Number.isFinite(warrantyStartAt.getTime())) {
      throw new BusinessException(
        '4001',
        'The original work order has no valid delivery date',
      );
    }
    const warrantyExpiresAt = new Date(
      warrantyStartAt.getTime() + warrantyDays * 24 * 60 * 60 * 1000,
    );
    if (warrantyExpiresAt.getTime() < Date.now()) {
      throw new BusinessException('4001', 'Warranty period has expired');
    }

    const claimNo = await this.documentNoService.generate(
      EDocumentType.WARRANTY_CLAIM,
    );
    const createdAt = new Date();
    if (warrantyExpiresAt.getTime() < createdAt.getTime()) {
      throw new BusinessException('4001', 'Warranty period has expired');
    }

    const claim = await this.warrantyClaimRepository.create(
      {
        claimNo,
        originalWorkOrderId: original._id,
        originalWorkOrderNo: original.workOrderNo,
        vehicleId: this.getVehicleId(original.vehicleId),
        description: dto.description.trim(),
        warrantyDays,
        warrantyExpiresAt,
        createdAt,
        isWithinWarranty: warrantyExpiresAt.getTime() >= createdAt.getTime(),
      },
      user,
    );
    return this.withCurrentWarrantyStatus(claim);
  }

  async findAll(status?: WarrantyClaimStatus) {
    const claims = await this.warrantyClaimRepository.findAll(status);
    const now = Date.now();
    return claims.map((claim) => this.withCurrentWarrantyStatus(claim, now));
  }

  async approve(id: string, dto: ApproveWarrantyClaimDto, user: AuthUser) {
    this.ensureManager(user);
    const session = await this.connection.startSession();
    try {
      const approved = await session.withTransaction(async () => {
        const claim = await this.getOpenClaim(id, session);
        this.ensureClaimFiledWithinWarranty(
          claim.createdAt,
          claim.warrantyExpiresAt,
        );
        const workOrder = await this.workOrderService.createWarrantyWorkOrder(
          {
            vehicleId: this.getVehicleId(claim.vehicleId),
            mileage: dto.mileage,
            complaints: [
              {
                title: `งานรับประกันจาก ${claim.originalWorkOrderNo}`,
                description: claim.description,
              },
            ],
            inspectionRequired: false,
            internalRemark: `Warranty claim ${claim.claimNo}`,
          },
          id,
          user,
          session,
        );
        const updated = await this.warrantyClaimRepository.approve(
          id,
          workOrder.workOrderNo,
          String(workOrder._id),
          user,
          session,
        );
        if (!updated) {
          throw new BusinessException(
            '4090',
            'Warranty claim status changed. Please refresh and try again',
          );
        }
        return updated;
      });

      if (!approved)
        throw new BusinessException('5001', 'Failed to approve warranty claim');
      return {
        ...this.withCurrentWarrantyStatus(approved),
        followUpWorkOrderStatus: 'WAITING_ASSIGNMENT',
      };
    } finally {
      await session.endSession();
    }
  }

  async reject(id: string, dto: RejectWarrantyClaimDto, user: AuthUser) {
    this.ensureManager(user);
    await this.getOpenClaim(id);
    const updated = await this.warrantyClaimRepository.reject(
      id,
      dto.reason.trim(),
      user,
    );
    if (!updated)
      throw new BusinessException(
        '4090',
        'Warranty claim status changed. Please refresh and try again',
      );
    return this.withCurrentWarrantyStatus(updated);
  }

  async close(id: string, user: AuthUser) {
    this.ensureManager(user);
    if (!Types.ObjectId.isValid(id))
      throw new BusinessException('4040', 'Warranty claim not found');

    const claim = await this.warrantyClaimRepository.findById(id);
    if (!claim) throw new BusinessException('4040', 'Warranty claim not found');
    if (claim.status !== 'APPROVED') {
      throw new BusinessException(
        '4001',
        'Only approved warranty claims can be closed',
      );
    }
    if (!claim.followUpWorkOrderId) {
      throw new BusinessException(
        '4001',
        'The warranty work order is not linked to this claim',
      );
    }

    const followUpWorkOrder = await this.workOrderService.getWorkOrderById(
      String(claim.followUpWorkOrderId),
    );
    if (followUpWorkOrder.status !== 'COMPLETED') {
      throw new BusinessException(
        '4001',
        'The warranty work order must be completed before closing the claim',
      );
    }

    const updated = await this.warrantyClaimRepository.close(id, user);
    if (!updated) {
      throw new BusinessException(
        '4090',
        'Warranty claim status changed. Please refresh and try again',
      );
    }
    return this.withCurrentWarrantyStatus(updated);
  }

  private async getOpenClaim(id: string, session?: ClientSession) {
    if (!Types.ObjectId.isValid(id))
      throw new BusinessException('4040', 'Warranty claim not found');
    const claim = await this.warrantyClaimRepository.findById(id, session);
    if (!claim) throw new BusinessException('4040', 'Warranty claim not found');
    if (claim.status !== 'OPEN')
      throw new BusinessException(
        '4001',
        'Only open warranty claims can be reviewed',
      );
    return claim;
  }

  private withCurrentWarrantyStatus<
    T extends { warrantyExpiresAt: Date | string },
  >(claim: T, now = Date.now()): T & { isWithinWarranty: boolean } {
    return {
      ...claim,
      isWithinWarranty: new Date(claim.warrantyExpiresAt).getTime() >= now,
    };
  }

  private getVehicleId(value: unknown): string {
    if (value instanceof Types.ObjectId) return value.toHexString();
    if (typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)) return value;
    if (value && typeof value === 'object' && '_id' in value) {
      return this.getVehicleId((value as { _id: unknown })._id);
    }

    throw new BusinessException(
      '4001',
      'Warranty claim has an invalid vehicle reference',
    );
  }

  private ensureManager(user: AuthUser) {
    if (
      ![EUserRole.SystemOwner, EUserRole.Admin, EUserRole.Manager].includes(
        user.role as EUserRole,
      )
    ) {
      throw new BusinessException('4030', 'Manager access is required');
    }
  }

  private ensureClaimFiledWithinWarranty(
    createdAt: Date | string,
    warrantyExpiresAt: Date | string,
  ): void {
    const claimCreatedAt = new Date(createdAt).getTime();
    const warrantyExpiry = new Date(warrantyExpiresAt).getTime();
    if (
      !Number.isFinite(claimCreatedAt) ||
      !Number.isFinite(warrantyExpiry) ||
      claimCreatedAt > warrantyExpiry
    ) {
      throw new BusinessException(
        '4001',
        'Warranty claim was created after the warranty period expired',
      );
    }
  }
}
