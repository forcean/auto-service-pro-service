jest.mock('src/routes/billing/services/billing.service', () => ({
  BillingService: class BillingService {},
}));
jest.mock('src/common/services/document-no.service', () => ({
  DocumentNoService: class DocumentNoService {},
}));
jest.mock(
  'src/repository/billing-approval/billing-approval.repository',
  () => ({
    BillingApprovalRepository: class BillingApprovalRepository {},
  }),
);

import { BillingApprovalService } from 'src/routes/billing/services/billing-approval.service';
import {
  EBillingApprovalStatus,
  EBillingApprovalType,
} from 'src/routes/billing/enums/billing-approval.enum';

describe('BillingApprovalService maker-checker (F-063, D16)', () => {
  const requestId = '507f1f77bcf86cd799439011';
  const KEY = '11111111-1111-4111-8111-111111111111';
  const cashier = { publicId: 'cashier-1', role: 'ACC' } as any;
  const approverPermissions = ['view:invoices', 'approve:billing-request'];
  const manager = {
    publicId: 'manager-1',
    role: 'MNG',
    permissions: approverPermissions,
  } as any;

  const pendingVoid = {
    _id: requestId,
    requestNo: 'BA2026000001',
    type: EBillingApprovalType.INVOICE_VOID,
    status: EBillingApprovalStatus.PENDING,
    targetKey: 'INVOICE:invoice-id',
    invoiceId: 'invoice-id',
    invoiceNo: 'IV2026000001',
    reason: 'Wrong customer',
    requestedBy: 'cashier-1',
  };

  const build = (stored: Record<string, unknown> | null = pendingVoid) => {
    const session = {
      withTransaction: jest.fn((work: () => Promise<unknown>) => work()),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const repository = {
      create: jest.fn((request: Record<string, unknown>) =>
        Promise.resolve({ ...request, status: 'PENDING' }),
      ),
      findById: jest.fn().mockResolvedValue(stored),
      findByIdempotencyKey: jest.fn().mockResolvedValue(null),
      decide: jest.fn((_id: string, status: string, decidedBy: string) =>
        Promise.resolve({ ...stored, status, decidedBy }),
      ),
      setResult: jest.fn((_id: string, resultRef: string) =>
        Promise.resolve({ ...stored, resultRef }),
      ),
      list: jest.fn(),
    };
    const billingService = {
      loadVoidableInvoice: jest
        .fn()
        .mockResolvedValue({ invoiceNo: 'IV2026000001' }),
      loadRefundableInvoice: jest
        .fn()
        .mockResolvedValue({ invoiceNo: 'IV2026000001' }),
      loadRefundablePrepayment: jest
        .fn()
        .mockResolvedValue({ invoice: { invoiceNo: 'IV2026000001' } }),
      voidInvoice: jest.fn().mockResolvedValue({ status: 'VOID' }),
      refundPayment: jest
        .fn()
        .mockResolvedValue({ refunds: [{ refundNo: 'RF-1' }] }),
      refundWorkOrderPrepayment: jest
        .fn()
        .mockResolvedValue({ refunds: [{ refundNo: 'RF-2' }] }),
    };
    const documentNo = {
      generate: jest.fn().mockResolvedValue('BA2026000001'),
    };
    const service = new BillingApprovalService(
      { startSession: jest.fn().mockResolvedValue(session) } as any,
      repository as any,
      billingService as any,
      documentNo as any,
    );
    return { service, session, repository, billingService };
  };

  describe('requests', () => {
    it('records a void request without touching the invoice or ledger', async () => {
      const { service, repository, billingService } = build();

      const request = await service.requestVoid(
        'invoice-id',
        { reason: ' Wrong customer ' },
        cashier,
      );

      expect(request).toMatchObject({
        type: EBillingApprovalType.INVOICE_VOID,
        status: 'PENDING',
        targetKey: 'INVOICE:invoice-id',
        invoiceNo: 'IV2026000001',
        reason: 'Wrong customer',
        requestedBy: 'cashier-1',
      });
      expect(repository.create).toHaveBeenCalled();
      expect(billingService.voidInvoice).not.toHaveBeenCalled();
    });

    it('checks the refundable amount before recording a refund request', async () => {
      const { service, repository, billingService } = build();
      billingService.loadRefundableInvoice.mockRejectedValue({
        resultCode: '4001',
      });

      await expect(
        service.requestInvoiceRefund(
          'invoice-id',
          { idempotencyKey: KEY, amount: 999, reason: 'Too much' },
          cashier,
        ),
      ).rejects.toEqual({ resultCode: '4001' });
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('records a prepayment refund request against the payment', async () => {
      const { service, billingService } = build();

      const request = await service.requestPrepaymentRefund(
        'WO2026000001',
        'PM-1',
        { idempotencyKey: KEY, amount: 50, reason: 'Surplus' },
        cashier,
      );

      expect(request).toMatchObject({
        type: EBillingApprovalType.PREPAYMENT_REFUND,
        targetKey: 'PAYMENT:WO2026000001:PM-1',
        amount: 50,
      });
      expect(billingService.refundWorkOrderPrepayment).not.toHaveBeenCalled();
    });

    it('refuses a second open request for the same invoice (409)', async () => {
      const { service, repository } = build();
      repository.create.mockRejectedValue({ code: 11000 });

      await expect(
        service.requestVoid('invoice-id', { reason: 'Again' }, cashier),
      ).rejects.toMatchObject({ resultCode: '4090', status: 409 });
    });

    it('returns the earlier request when the same idempotency key is replayed', async () => {
      const { service, repository, billingService } = build();
      const earlier = {
        type: EBillingApprovalType.INVOICE_REFUND,
        targetKey: 'INVOICE:invoice-id',
        amount: 50,
      };
      repository.findByIdempotencyKey.mockResolvedValue(earlier);

      const result = await service.requestInvoiceRefund(
        'invoice-id',
        { amount: 50, reason: 'Duplicate', idempotencyKey: 'key-1' },
        cashier,
      );

      expect(result).toBe(earlier);
      expect(billingService.loadRefundableInvoice).not.toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('refuses an idempotency key reused for a different amount (409)', async () => {
      const { service, repository } = build();
      repository.findByIdempotencyKey.mockResolvedValue({
        type: EBillingApprovalType.INVOICE_REFUND,
        targetKey: 'INVOICE:invoice-id',
        amount: 50,
      });

      await expect(
        service.requestInvoiceRefund(
          'invoice-id',
          { amount: 80, reason: 'Changed', idempotencyKey: 'key-1' },
          cashier,
        ),
      ).rejects.toMatchObject({ resultCode: '4090' });
    });
  });

  describe('approve', () => {
    it('lets a different manager approve and voids inside the same transaction', async () => {
      const { service, session, repository, billingService } = build();

      const result = await service.approve(requestId, {}, manager);

      expect(repository.decide).toHaveBeenCalledWith(
        requestId,
        EBillingApprovalStatus.APPROVED,
        'manager-1',
        undefined,
        session,
      );
      expect(billingService.voidInvoice).toHaveBeenCalledWith(
        'invoice-id',
        { reason: 'Wrong customer' },
        manager,
        session,
      );
      expect(repository.setResult).toHaveBeenCalledWith(
        requestId,
        'IV2026000001',
        session,
      );
      expect(result.resultRef).toBe('IV2026000001');
    });

    it('posts an approved invoice refund and stores the refund number', async () => {
      const { service, billingService, repository, session } = build({
        ...pendingVoid,
        type: EBillingApprovalType.INVOICE_REFUND,
        amount: 50,
        method: 'CASH',
      });

      await service.approve(requestId, { note: 'ok' }, manager);

      expect(billingService.refundPayment).toHaveBeenCalledWith(
        'invoice-id',
        {
          idempotencyKey: `billing-approval:${String(requestId)}`,
          amount: 50,
          reason: 'Wrong customer',
          method: 'CASH',
        },
        manager,
        session,
      );
      expect(repository.setResult).toHaveBeenCalledWith(
        requestId,
        'RF-1',
        session,
      );
    });

    it('refuses the requester approving their own request (403)', async () => {
      const { service, billingService, repository } = build();

      await expect(
        service.approve(requestId, {}, {
          publicId: 'cashier-1',
          role: 'ADM',
          permissions: approverPermissions,
        } as any),
      ).rejects.toMatchObject({ resultCode: '4030', status: 403 });
      expect(repository.decide).not.toHaveBeenCalled();
      expect(billingService.voidInvoice).not.toHaveBeenCalled();
    });

    it.each(['ACC', 'SAL', 'STC', 'MEC'])(
      'refuses %s without approve:billing-request as an approver (403)',
      async (role) => {
        const { service, billingService } = build();

        await expect(
          service.approve(requestId, {}, {
            publicId: 'other',
            role,
            permissions: ['view:invoices', 'void:invoice', 'create:refund'],
          } as any),
        ).rejects.toMatchObject({ resultCode: '4030', status: 403 });
        expect(billingService.voidInvoice).not.toHaveBeenCalled();
      },
    );

    it('does not post twice when the request was already decided (409)', async () => {
      const { service, billingService } = build({
        ...pendingVoid,
        status: EBillingApprovalStatus.APPROVED,
      });

      await expect(
        service.approve(requestId, {}, manager),
      ).rejects.toMatchObject({ resultCode: '4090', status: 409 });
      expect(billingService.voidInvoice).not.toHaveBeenCalled();
    });

    it('does not post when a concurrent approver won the race (409)', async () => {
      const { service, repository, billingService } = build();
      repository.decide.mockResolvedValue(null as never);

      await expect(
        service.approve(requestId, {}, manager),
      ).rejects.toMatchObject({ resultCode: '4090' });
      expect(billingService.voidInvoice).not.toHaveBeenCalled();
    });

    it('returns 404 for an unknown request', async () => {
      const { service } = build(null);

      await expect(
        service.approve(requestId, {}, manager),
      ).rejects.toMatchObject({ resultCode: '4040', status: 404 });
    });
  });

  describe('reject', () => {
    it('records the rejection without any ledger effect', async () => {
      const { service, repository, billingService } = build();

      const result = await service.reject(
        requestId,
        { reason: ' Not needed ' },
        manager,
      );

      expect(repository.decide).toHaveBeenCalledWith(
        requestId,
        EBillingApprovalStatus.REJECTED,
        'manager-1',
        'Not needed',
      );
      expect(result.status).toBe(EBillingApprovalStatus.REJECTED);
      expect(billingService.voidInvoice).not.toHaveBeenCalled();
      expect(billingService.refundPayment).not.toHaveBeenCalled();
    });

    it('refuses the requester rejecting their own request (403)', async () => {
      const { service, repository } = build();

      await expect(
        service.reject(requestId, { reason: 'x' }, {
          publicId: 'cashier-1',
          role: 'MNG',
          permissions: approverPermissions,
        } as any),
      ).rejects.toMatchObject({ resultCode: '4030' });
      expect(repository.decide).not.toHaveBeenCalled();
    });
  });
});
