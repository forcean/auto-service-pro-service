import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession, Connection, Types } from 'mongoose';
import { EDocumentType } from 'src/common/enums/document-type.enum';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { DocumentNoService } from 'src/common/services/document-no.service';
import { getPagination } from 'src/common/utils/pagination.util';
import { isDuplicateKeyError } from 'src/common/utils/mongo-error.util';
import {
  BillingApprovalRecord,
  BillingApprovalRepository,
} from 'src/repository/billing-approval/billing-approval.repository';
import { AuthUser } from 'src/types/user.type';
import { BillingService } from './billing.service';
import { APPROVE_BILLING_REQUEST_PERMISSION } from '../constants/billing-permissions.constant';
import {
  ApproveBillingRequestDto,
  BillingApprovalListQueryDto,
  CreateRefundDto,
  RejectBillingRequestDto,
  VoidInvoiceDto,
} from '../dtos/billing.dto';
import {
  EBillingApprovalStatus,
  EBillingApprovalType,
} from '../enums/billing-approval.enum';

interface IRequestDraft {
  type: EBillingApprovalType;
  targetKey: string;
  reason: string;
  invoiceId?: string;
  invoiceNo?: string;
  workOrderNo?: string;
  paymentNo?: string;
  amount?: number;
  method?: CreateRefundDto['method'];
  idempotencyKey?: string;
}

interface IRefundResult {
  refunds?: Array<{ refundNo?: string }>;
}

/**
 * Maker-checker for invoice voids and refunds (F-063, D16). A request only
 * records the intent; the ledger, invoice and payment change when a
 * different SO, ADM or MNG user approves it.
 */
@Injectable()
export class BillingApprovalService {
  constructor(
    @InjectConnection('autoservice')
    private readonly connection: Connection,
    @Inject(BillingApprovalRepository)
    private readonly repository: BillingApprovalRepository,
    @Inject(BillingService)
    private readonly billingService: BillingService,
    @Inject(DocumentNoService)
    private readonly documentNoService: DocumentNoService,
  ) {}

  async requestVoid(
    invoiceId: string,
    dto: VoidInvoiceDto,
    user: AuthUser,
  ): Promise<BillingApprovalRecord> {
    const invoice = await this.billingService.loadVoidableInvoice(invoiceId);
    return this.createRequest(
      {
        type: EBillingApprovalType.INVOICE_VOID,
        targetKey: this.invoiceTarget(invoiceId),
        reason: dto.reason.trim(),
        invoiceId,
        invoiceNo: String(invoice.invoiceNo),
      },
      user,
    );
  }

  async requestInvoiceRefund(
    invoiceId: string,
    dto: CreateRefundDto,
    user: AuthUser,
  ): Promise<BillingApprovalRecord> {
    const draft: IRequestDraft = {
      type: EBillingApprovalType.INVOICE_REFUND,
      targetKey: this.invoiceTarget(invoiceId),
      reason: dto.reason.trim(),
      invoiceId,
      amount: dto.amount,
      method: dto.method,
      idempotencyKey: dto.idempotencyKey,
    };
    const replay = await this.findReplay(draft);
    if (replay) return replay;

    const invoice = await this.billingService.loadRefundableInvoice(
      invoiceId,
      dto.amount,
    );
    return this.createRequest(
      { ...draft, invoiceNo: String(invoice.invoiceNo) },
      user,
    );
  }

  async requestPrepaymentRefund(
    workOrderNo: string,
    paymentNo: string,
    dto: CreateRefundDto,
    user: AuthUser,
  ): Promise<BillingApprovalRecord> {
    const draft: IRequestDraft = {
      type: EBillingApprovalType.PREPAYMENT_REFUND,
      targetKey: `PAYMENT:${workOrderNo}:${paymentNo}`,
      reason: dto.reason.trim(),
      workOrderNo,
      paymentNo,
      amount: dto.amount,
      method: dto.method,
      idempotencyKey: dto.idempotencyKey,
    };
    const replay = await this.findReplay(draft);
    if (replay) return replay;

    const { invoice } = await this.billingService.loadRefundablePrepayment(
      workOrderNo,
      paymentNo,
      dto.amount,
    );
    return this.createRequest(
      { ...draft, invoiceNo: String(invoice.invoiceNo) },
      user,
    );
  }

  async list(query: BillingApprovalListQueryDto) {
    const { page, limit, skip } = getPagination(query);
    const { data, total } = await this.repository.list(
      { status: query.status },
      skip,
      limit,
    );
    return { data, total, page, limit };
  }

  /** Approves a request and performs the void or refund in one transaction. */
  async approve(
    id: string,
    dto: ApproveBillingRequestDto,
    user: AuthUser,
  ): Promise<BillingApprovalRecord> {
    this.assertApprover(user);
    this.assertRequestId(id);
    const session = await this.connection.startSession();
    try {
      return await session.withTransaction(async () => {
        const request = await this.loadPendingRequest(id, user, session);
        const decided = await this.repository.decide(
          id,
          EBillingApprovalStatus.APPROVED,
          user.publicId,
          dto.note?.trim(),
          session,
        );
        if (!decided) throw this.alreadyDecided();

        const resultRef = await this.execute(request, user, session);
        const completed = await this.repository.setResult(
          id,
          resultRef,
          session,
        );
        return completed ?? decided;
      });
    } finally {
      await session.endSession();
    }
  }

  async reject(
    id: string,
    dto: RejectBillingRequestDto,
    user: AuthUser,
  ): Promise<BillingApprovalRecord> {
    this.assertApprover(user);
    this.assertRequestId(id);
    await this.loadPendingRequest(id, user);
    const rejected = await this.repository.decide(
      id,
      EBillingApprovalStatus.REJECTED,
      user.publicId,
      dto.reason.trim(),
    );
    if (!rejected) throw this.alreadyDecided();
    return rejected;
  }

  /** Runs the approved action and returns the document it produced. */
  private async execute(
    request: BillingApprovalRecord,
    approver: AuthUser,
    session: ClientSession,
  ): Promise<string> {
    const refund: CreateRefundDto = {
      // One refund per approval request, even if the approval is retried.
      idempotencyKey: `billing-approval:${String(request._id)}`,
      amount: Number(request.amount),
      reason: request.reason,
      method: request.method,
    };
    switch (request.type) {
      case EBillingApprovalType.INVOICE_VOID:
        await this.billingService.voidInvoice(
          String(request.invoiceId),
          { reason: request.reason },
          approver,
          session,
        );
        return String(request.invoiceNo);
      case EBillingApprovalType.INVOICE_REFUND:
        return this.lastRefundNo(
          await this.billingService.refundPayment(
            String(request.invoiceId),
            refund,
            approver,
            session,
          ),
        );
      case EBillingApprovalType.PREPAYMENT_REFUND:
        return this.lastRefundNo(
          await this.billingService.refundWorkOrderPrepayment(
            String(request.workOrderNo),
            String(request.paymentNo),
            refund,
            approver,
            session,
          ),
        );
    }
  }

  private async createRequest(
    draft: IRequestDraft,
    user: AuthUser,
  ): Promise<BillingApprovalRecord> {
    try {
      return await this.repository.create({
        ...draft,
        requestNo: await this.documentNoService.generate(
          EDocumentType.BILLING_APPROVAL,
        ),
        requestedBy: user.publicId,
        requestedAt: new Date(),
      });
    } catch (error: unknown) {
      if (!isDuplicateKeyError(error)) throw error;
      const replay = await this.findReplay(draft);
      if (replay) return replay;
      throw new BusinessException(
        '4090',
        'Another void or refund for this document is already awaiting approval',
        HttpStatus.CONFLICT,
      );
    }
  }

  /** Returns the earlier request when a client retries with the same key. */
  private async findReplay(
    draft: IRequestDraft,
  ): Promise<BillingApprovalRecord | null> {
    if (!draft.idempotencyKey) return null;
    const existing = await this.repository.findByIdempotencyKey(
      draft.idempotencyKey,
    );
    if (!existing) return null;
    const isSameRequest =
      existing.type === draft.type &&
      existing.targetKey === draft.targetKey &&
      Math.abs(Number(existing.amount ?? 0) - Number(draft.amount ?? 0)) <
        0.005;
    if (!isSameRequest) {
      throw new BusinessException(
        '4090',
        'Idempotency key was already used for a different request',
        HttpStatus.CONFLICT,
      );
    }
    return existing;
  }

  private async loadPendingRequest(
    id: string,
    user: AuthUser,
    session?: ClientSession,
  ): Promise<BillingApprovalRecord> {
    const request = await this.repository.findById(id, session);
    if (!request) {
      throw new BusinessException(
        '4040',
        'Approval request not found',
        HttpStatus.NOT_FOUND,
      );
    }
    if (request.status !== EBillingApprovalStatus.PENDING) {
      throw this.alreadyDecided();
    }
    if (request.requestedBy === user.publicId) {
      throw new BusinessException(
        '4030',
        'The requester cannot decide their own request',
        HttpStatus.FORBIDDEN,
      );
    }
    return request;
  }

  /** D16: the permission is held by SO, ADM and MNG. */
  private assertApprover(user: AuthUser): void {
    if (user.permissions?.includes(APPROVE_BILLING_REQUEST_PERMISSION)) return;
    throw new BusinessException(
      '4030',
      'You do not have permission to approve billing requests',
      HttpStatus.FORBIDDEN,
    );
  }

  private assertRequestId(id: string): void {
    if (!Types.ObjectId.isValid(id)) {
      throw new BusinessException('4001', 'Invalid approval request id');
    }
  }

  private alreadyDecided(): BusinessException {
    return new BusinessException(
      '4090',
      'The request is no longer awaiting approval',
      HttpStatus.CONFLICT,
    );
  }

  private invoiceTarget(invoiceId: string): string {
    return `INVOICE:${invoiceId}`;
  }

  private lastRefundNo(result: unknown): string {
    const refunds = (result as IRefundResult | null)?.refunds ?? [];
    return refunds.at(-1)?.refundNo ?? '';
  }
}
