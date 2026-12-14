jest.mock('src/repository/quotation/quotation.repository', () => ({
  QuotationRepository: class QuotationRepository {},
}));
jest.mock('src/routes/work-order/services/work-order.service', () => ({
  WorkOrderService: class WorkOrderService {},
}));
jest.mock('src/common/services/document-no.service', () => ({
  DocumentNoService: class DocumentNoService {},
}));
jest.mock('src/routes/products/services/products.service', () => ({
  ProductsService: class ProductsService {},
}));

import { EWorkOrderStatus } from 'src/routes/work-order/enums/work-order.enum';
import { Types } from 'mongoose';
import { EQuotationStatus } from 'src/routes/quotation/enums/quotation.enum';
import { QuotationService } from 'src/routes/quotation/services/quotation.service';

describe('QuotationService work-order status flow', () => {
  const user = { id: 'staff-id', publicId: 'staff-1' } as any;
  const createSession = () => ({
    startTransaction: jest.fn(),
    commitTransaction: jest.fn().mockResolvedValue(undefined),
    abortTransaction: jest.fn().mockResolvedValue(undefined),
    endSession: jest.fn().mockResolvedValue(undefined),
    inTransaction: jest.fn().mockReturnValue(true),
  });

  it('rounds quotation line amounts, discounts, and VAT to satang', async () => {
    const service = new QuotationService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const result = await (service as any).prepareQuotation({
      items: [
        {
          itemType: 'LABOR',
          description: 'Labor',
          quantity: 3,
          unitPrice: 0.1,
          discountAmount: 0.1,
        },
      ],
      includeVat: true,
      taxPercent: 7,
      discountAmount: 0.05,
    });

    expect(result.items[0].totalAmount).toBe(0.2);
    expect(result.laborTotal).toBe(0.2);
    expect(result.quotationDiscount).toBe(0.05);
    expect(result.vatAmount).toBe(0.01);
    expect(result.grandTotal).toBe(0.16);
  });

  it('requires exempt-vat:quotation and a reason to exempt VAT (D12)', async () => {
    const service = new QuotationService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const quotation = {
      items: [
        {
          itemType: 'LABOR',
          description: 'Labor',
          quantity: 1,
          unitPrice: 100,
        },
      ],
      includeVat: false,
      taxPercent: 7,
      taxExemptReason: 'Tax-exempt transaction reference',
    };
    const sales = { role: 'SAL', permissions: ['create:quotation'] };
    const manager = { role: 'MNG', permissions: ['exempt-vat:quotation'] };

    await expect(
      (service as any).prepareQuotation(quotation, sales),
    ).rejects.toMatchObject({ resultCode: '4030', status: 403 });
    await expect(
      (service as any).prepareQuotation(
        { ...quotation, taxExemptReason: undefined },
        manager,
      ),
    ).rejects.toMatchObject({ resultCode: '4001' });

    const result = await (service as any).prepareQuotation(quotation, manager);
    expect(result.includeVat).toBe(false);
    expect(result.taxPercent).toBe(7);
    expect(result.taxExemptReason).toBe(quotation.taxExemptReason);
    expect(result.vatAmount).toBe(0);

    // Keeping an exemption that was already approved needs no permission.
    const kept = await (service as any).prepareQuotation(
      quotation,
      sales,
      true,
    );
    expect(kept.includeVat).toBe(false);
  });

  it('rejects VAT rates other than the current registered rate', async () => {
    const service = new QuotationService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(
      (service as any).prepareQuotation(
        {
          items: [
            {
              itemType: 'LABOR',
              description: 'Labor',
              quantity: 1,
              unitPrice: 100,
            },
          ],
          includeVat: true,
          taxPercent: 10,
        },
        { role: 'SAL' },
      ),
    ).rejects.toThrow('Business Exception');
  });

  it('creates quotations as drafts so they can be explicitly submitted', async () => {
    const session = createSession();
    const quotationRepository = {
      createQuotation: jest
        .fn()
        .mockResolvedValue({ _id: { toString: () => 'quote-id' } }),
    };
    const workOrderService = {
      getWorkOrderById: jest.fn().mockResolvedValue({}),
      updateCurrentQuotation: jest.fn().mockResolvedValue({}),
    };
    const service = new QuotationService(
      { startSession: jest.fn().mockResolvedValue(session) } as any,
      quotationRepository as any,
      workOrderService as any,
      { generate: jest.fn().mockResolvedValue('QT-1') } as any,
      {} as any,
      {
        hasPendingAdditionalProblems: jest.fn().mockResolvedValue(false),
      } as any,
    );
    jest.spyOn(service as any, 'prepareQuotation').mockResolvedValue({
      includeVat: false,
      taxPercent: 7,
      partTotal: 0,
      laborTotal: 100,
      serviceTotal: 0,
      quotationDiscount: 0,
      vatAmount: 0,
      grandTotal: 100,
      items: [],
    });

    await service.createQuotation(
      { workOrderId: 'work-order-id' } as any,
      user,
    );

    expect(quotationRepository.createQuotation).toHaveBeenCalledWith(
      expect.objectContaining({ status: EQuotationStatus.DRAFT }),
      user,
      session,
    );
  });

  it('does not create a standalone quotation while an additional problem is pending', async () => {
    const session = createSession();
    const quotationRepository = { createQuotation: jest.fn() };
    const workOrderService = {
      getWorkOrderById: jest.fn().mockResolvedValue({
        workOrderNo: 'WO-1',
        status: EWorkOrderStatus.IN_PROGRESS,
      }),
    };
    const service = new QuotationService(
      { startSession: jest.fn().mockResolvedValue(session) } as any,
      quotationRepository as any,
      workOrderService as any,
      { generate: jest.fn().mockResolvedValue('QT-1') } as any,
      {} as any,
      {
        hasPendingAdditionalProblems: jest.fn().mockResolvedValue(true),
      } as any,
    );

    await expect(
      service.createQuotation({ workOrderId: 'work-order-id' } as any, user),
    ).rejects.toThrow('Business Exception');
    expect(quotationRepository.createQuotation).not.toHaveBeenCalled();
  });

  it('moves a draft and its waiting work order to customer approval atomically', async () => {
    const session = createSession();
    const quotationRepository = {
      updateStatus: jest.fn().mockResolvedValue({
        toObject: () => ({ _id: { toString: () => 'quote-id' } }),
      }),
    };
    const workOrderService = {
      getWorkOrderByNo: jest
        .fn()
        .mockResolvedValue({ status: EWorkOrderStatus.WAITING_QUOTATION }),
      updateStatus: jest.fn().mockResolvedValue({}),
    };
    const service = new QuotationService(
      { startSession: jest.fn().mockResolvedValue(session) } as any,
      quotationRepository as any,
      workOrderService as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(service, 'getQuotationByNo').mockResolvedValue({
      id: 'quote-id',
      quotationNo: 'QT-1',
      status: EQuotationStatus.DRAFT,
      isLatest: true,
      workOrder: { workOrderNo: 'WO-1' },
    } as any);

    await service.submitForApproval('QT-1', user);

    expect(quotationRepository.updateStatus).toHaveBeenCalledWith(
      'quote-id',
      EQuotationStatus.PENDING_APPROVAL,
      user,
      session,
    );
    expect(workOrderService.updateStatus).toHaveBeenCalledWith(
      'WO-1',
      EWorkOrderStatus.WAITING_APPROVAL,
      user,
      session,
    );
    expect(session.commitTransaction).toHaveBeenCalled();
  });

  it('preserves the approved base quotation and links the new problem while repair remains active', async () => {
    const session = createSession();
    const additionalProblemId = new Types.ObjectId().toString();
    const createdQuotation = {
      _id: { toString: () => 'new-quote-id' },
      toObject: () => ({ _id: 'new-quote-id', quotationNo: 'QT-2' }),
    };
    const originalItem = {
      itemType: 'PART',
      productId: 'old-product',
      sku: 'OLD-1',
      description: 'Existing part',
      quantity: 1,
      unitPrice: 100,
      discountAmount: 0,
      totalAmount: 100,
    };
    const quotationRepository = {
      markOldVersion: jest.fn().mockResolvedValue({}),
      createQuotation: jest.fn().mockResolvedValue(createdQuotation),
    };
    const workOrderService = {
      getWorkOrderByNo: jest.fn().mockResolvedValue({
        workOrderNo: 'WO-1',
        status: EWorkOrderStatus.IN_PROGRESS,
        currentQuotationId: 'quote-id',
      }),
      updateCurrentQuotation: jest.fn().mockResolvedValue({}),
    };
    const documentNoService = { generate: jest.fn().mockResolvedValue('QT-2') };
    const taskRepository = {
      hasPendingAdditionalProblems: jest.fn().mockResolvedValue(true),
      findPendingAdditionalProblem: jest.fn().mockResolvedValue({
        additionalProblems: [
          {
            _id: new Types.ObjectId(additionalProblemId),
            reportedAgainstQuotationId: { toString: () => 'quote-id' },
          },
        ],
      }),
    };
    const service = new QuotationService(
      { startSession: jest.fn().mockResolvedValue(session) } as any,
      quotationRepository as any,
      workOrderService as any,
      documentNoService as any,
      {} as any,
      taskRepository as any,
    );
    jest.spyOn(service, 'getQuotationByNo').mockResolvedValue({
      id: 'quote-id',
      quotationNo: 'QT-1',
      status: EQuotationStatus.APPROVED,
      additionalProblemId: 'previous-problem-id',
      isLatest: true,
      version: 1,
      includeVat: true,
      taxPercent: 7,
      discountAmount: 0,
      items: [originalItem],
      workOrder: { id: 'work-order-id', workOrderNo: 'WO-1' },
    } as any);
    const revisionItems = [
      originalItem,
      { itemType: 'PART', sku: 'NEW-1', quantity: 1 },
    ];
    jest.spyOn(service as any, 'prepareQuotation').mockResolvedValue({
      includeVat: true,
      taxPercent: 7,
      partTotal: 200,
      laborTotal: 0,
      serviceTotal: 0,
      quotationDiscount: 0,
      vatAmount: 14,
      grandTotal: 214,
      items: revisionItems,
    });

    await service.createRevision(
      'quote-id',
      {
        additionalProblemId,
        additionalItems: [
          {
            itemType: 'PART',
            productId: 'new-product',
            sku: 'NEW-1',
            quantity: 1,
          },
        ],
      } as any,
      user,
    );

    const preparedPayload = (service as any).prepareQuotation.mock.calls[0][0];
    expect(preparedPayload.items).toHaveLength(2);
    expect(preparedPayload.items[0]).toEqual(
      expect.objectContaining({ productId: 'old-product', sku: 'OLD-1' }),
    );
    expect(preparedPayload.items[1]).toEqual(
      expect.objectContaining({
        productId: 'new-product',
        sku: 'NEW-1',
        quantity: 1,
      }),
    );
    expect(quotationRepository.createQuotation).toHaveBeenCalledWith(
      expect.objectContaining({
        status: EQuotationStatus.PENDING_APPROVAL,
        additionalProblemId,
        items: revisionItems,
      }),
      user,
      session,
    );
    expect(workOrderService.updateCurrentQuotation).toHaveBeenCalledWith(
      'work-order-id',
      'new-quote-id',
      user,
      session,
    );
    expect(taskRepository.findPendingAdditionalProblem).toHaveBeenCalledWith(
      'WO-1',
      additionalProblemId,
      session,
    );

    taskRepository.findPendingAdditionalProblem.mockResolvedValue({
      additionalProblems: [{ _id: new Types.ObjectId(additionalProblemId) }],
    });
    await expect(
      service.createRevision(
        'quote-id',
        {
          additionalProblemId,
          additionalItems: [
            {
              itemType: 'PART',
              productId: 'new-product',
              sku: 'NEW-1',
              quantity: 1,
            },
          ],
        } as any,
        user,
      ),
    ).resolves.toBeDefined();

    quotationRepository.markOldVersion.mockClear();
    taskRepository.findPendingAdditionalProblem.mockResolvedValue(null);
    await expect(
      service.createRevision(
        'quote-id',
        {
          additionalProblemId,
          additionalItems: [
            {
              itemType: 'PART',
              productId: 'new-product',
              sku: 'NEW-1',
              quantity: 1,
            },
          ],
        } as any,
        user,
      ),
    ).rejects.toThrow('Business Exception');
    expect(quotationRepository.markOldVersion).not.toHaveBeenCalled();

    taskRepository.findPendingAdditionalProblem.mockResolvedValue({
      additionalProblems: [
        {
          _id: new Types.ObjectId(additionalProblemId),
          reportedAgainstQuotationId: { toString: () => 'another-quote-id' },
        },
      ],
    });
    await expect(
      service.createRevision(
        'quote-id',
        {
          additionalProblemId,
          additionalItems: [
            {
              itemType: 'PART',
              productId: 'new-product',
              sku: 'NEW-1',
              quantity: 1,
            },
          ],
        } as any,
        user,
      ),
    ).rejects.toThrow('Business Exception');
    expect(quotationRepository.markOldVersion).not.toHaveBeenCalled();
  });

  it('keeps an active work order in repair after customer approves an additional quotation', async () => {
    const session = createSession();
    const quotationRepository = {
      approveQuotation: jest
        .fn()
        .mockResolvedValue({ _id: { toString: () => 'quote-id' } }),
    };
    const workOrderService = {
      getWorkOrderByNo: jest.fn().mockResolvedValue({
        workOrderNo: 'WO-1',
        status: EWorkOrderStatus.IN_PROGRESS,
      }),
      updateStatus: jest.fn(),
    };
    const taskRepository = {
      findPendingAdditionalProblem: jest
        .fn()
        .mockResolvedValue({ additionalProblems: [] }),
    };
    const service = new QuotationService(
      { startSession: jest.fn().mockResolvedValue(session) } as any,
      quotationRepository as any,
      workOrderService as any,
      {} as any,
      {} as any,
      taskRepository as any,
    );
    jest.spyOn(service, 'getQuotationByNo').mockResolvedValue({
      id: 'quote-id',
      status: EQuotationStatus.PENDING_APPROVAL,
      isLatest: true,
      additionalProblemId: 'problem-id',
      workOrder: { workOrderNo: 'WO-1' },
    } as any);

    await service.approveQuotation(
      'QT-2',
      { customerName: 'Customer', method: 'PHONE' } as any,
      user,
    );

    expect(workOrderService.updateStatus).not.toHaveBeenCalled();
    expect(taskRepository.findPendingAdditionalProblem).toHaveBeenCalledWith(
      'WO-1',
      'problem-id',
      session,
    );
    expect(session.commitTransaction).toHaveBeenCalled();
  });

  it('recovers legacy pending quotations by applying both valid transitions', async () => {
    const session = createSession();
    const quotationRepository = {
      approveQuotation: jest
        .fn()
        .mockResolvedValue({ _id: { toString: () => 'quote-id' } }),
    };
    const workOrderService = {
      getWorkOrderByNo: jest
        .fn()
        .mockResolvedValue({ status: EWorkOrderStatus.WAITING_QUOTATION }),
      updateStatus: jest.fn().mockResolvedValue({}),
    };
    const service = new QuotationService(
      { startSession: jest.fn().mockResolvedValue(session) } as any,
      quotationRepository as any,
      workOrderService as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(service, 'getQuotationByNo').mockResolvedValue({
      id: 'quote-id',
      quotationNo: 'QT-1',
      status: EQuotationStatus.PENDING_APPROVAL,
      isLatest: true,
      workOrder: { workOrderNo: 'WO-1' },
    } as any);

    await service.approveQuotation(
      'QT-1',
      { customerName: 'Customer', method: 'PHONE' } as any,
      user,
    );

    expect(workOrderService.updateStatus.mock.calls).toEqual([
      ['WO-1', EWorkOrderStatus.WAITING_APPROVAL, user, session],
      ['WO-1', EWorkOrderStatus.WAITING_ASSIGNMENT, user, session],
    ]);
    expect(session.commitTransaction).toHaveBeenCalled();
  });
  describe('state guards (F-028, F-029, F-030)', () => {
    const pendingQuote = {
      id: 'quote-id',
      quotationNo: 'QT-1',
      status: EQuotationStatus.PENDING_APPROVAL,
      isLatest: true,
      workOrder: { id: 'wo-id', workOrderNo: 'WO-1' },
    };
    const build = (
      quote: Record<string, unknown>,
      repo: Record<string, jest.Mock> = {},
    ) => {
      const session = createSession();
      const quotationRepository = {
        approveQuotation: jest.fn().mockResolvedValue(null),
        rejectQuotation: jest.fn().mockResolvedValue(null),
        updateDraftQuotation: jest.fn(),
        ...repo,
      };
      const workOrderService = {
        getWorkOrderByNo: jest.fn().mockResolvedValue({
          workOrderNo: 'WO-1',
          status: EWorkOrderStatus.WAITING_APPROVAL,
        }),
        updateStatus: jest.fn(),
      };
      const service = new QuotationService(
        { startSession: jest.fn().mockResolvedValue(session) } as any,
        quotationRepository as any,
        workOrderService as any,
        {} as any,
        {} as any,
        {} as any,
      );
      const getByNo = jest
        .spyOn(service, 'getQuotationByNo')
        .mockResolvedValue(quote as any);
      return { service, session, quotationRepository, getByNo };
    };
    const expectConflict = async (promise: Promise<unknown>) => {
      await expect(promise).rejects.toMatchObject({
        resultCode: '4090',
        status: 409,
      });
    };

    it('refuses to edit a quotation that is no longer a draft', async () => {
      const { service, quotationRepository, session } = build(pendingQuote);

      await expectConflict(
        service.updateQuotation(
          'QT-1',
          { workOrderId: 'wo-id', items: [] } as any,
          user,
        ),
      );
      expect(quotationRepository.updateDraftQuotation).not.toHaveBeenCalled();
      expect(session.abortTransaction).toHaveBeenCalled();
    });

    it('refuses to move a draft quotation to another work order', async () => {
      const { service, quotationRepository } = build({
        ...pendingQuote,
        status: EQuotationStatus.DRAFT,
      });

      await expect(
        service.updateQuotation(
          'QT-1',
          { workOrderId: 'other-wo', items: [] } as any,
          user,
        ),
      ).rejects.toMatchObject({ resultCode: '4001', status: 400 });
      expect(quotationRepository.updateDraftQuotation).not.toHaveBeenCalled();
    });

    it('reads the quotation inside the transaction before rejecting', async () => {
      const { service, session, getByNo } = build(pendingQuote, {
        rejectQuotation: jest.fn().mockResolvedValue({ id: 'quote-id' }),
      });

      await service.rejectQuotation(
        'QT-1',
        { reason: 'too expensive', method: 'PHONE' } as any,
        user,
      );

      expect(getByNo).toHaveBeenCalledWith('QT-1', session);
      expect(session.commitTransaction).toHaveBeenCalled();
    });

    it('refuses to reject an older version of a quotation', async () => {
      const { service, quotationRepository } = build({
        ...pendingQuote,
        isLatest: false,
      });

      await expect(
        service.rejectQuotation('QT-1', { reason: 'x' } as any, user),
      ).rejects.toMatchObject({ resultCode: '4001' });
      expect(quotationRepository.rejectQuotation).not.toHaveBeenCalled();
    });

    it('returns 409 when a concurrent request already decided the quotation', async () => {
      const approve = build(pendingQuote);
      await expectConflict(
        approve.service.approveQuotation(
          'QT-1',
          { customerName: 'C', method: 'PHONE' } as any,
          user,
        ),
      );
      expect(approve.session.abortTransaction).toHaveBeenCalled();

      const reject = build(pendingQuote);
      await expectConflict(
        reject.service.rejectQuotation('QT-1', { reason: 'x' } as any, user),
      );
    });

    it('refuses to approve an expired quotation', async () => {
      const { service, quotationRepository } = build({
        ...pendingQuote,
        validUntil: new Date(Date.now() - 60_000).toISOString(),
      });

      await expectConflict(
        service.approveQuotation(
          'QT-1',
          { customerName: 'C', method: 'PHONE' } as any,
          user,
        ),
      );
      expect(quotationRepository.approveQuotation).not.toHaveBeenCalled();
    });
  });

  describe('setVatExemption (D12)', () => {
    const draft = {
      id: 'quote-id',
      quotationNo: 'QT-1',
      status: EQuotationStatus.DRAFT,
      partTotal: 600,
      laborTotal: 400,
      serviceTotal: 0,
      discountAmount: 100,
      taxPercent: 7,
      includeVat: true,
      workOrder: { id: 'wo-id', workOrderNo: 'WO-1' },
    };
    const accountant = {
      id: 'acc-id',
      publicId: 'acc-1',
      role: 'ACC',
      permissions: ['exempt-vat:quotation'],
    } as any;
    const build = (quote: Record<string, unknown> = draft) => {
      const session = {
        withTransaction: jest.fn((fn: () => Promise<unknown>) => fn()),
        endSession: jest.fn().mockResolvedValue(undefined),
      };
      const quotationRepository = {
        updateDraftQuotation: jest.fn().mockResolvedValue({ _id: 'quote-id' }),
      };
      const service = new QuotationService(
        { startSession: jest.fn().mockResolvedValue(session) } as any,
        quotationRepository as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      jest.spyOn(service, 'getQuotationByNo').mockResolvedValue(quote as any);
      return { service, quotationRepository, session };
    };

    it('exempts a draft and recalculates only the VAT totals', async () => {
      const { service, quotationRepository, session } = build();

      await service.setVatExemption(
        'QT-1',
        { exempt: true, reason: 'Embassy' },
        accountant,
      );

      expect(quotationRepository.updateDraftQuotation).toHaveBeenCalledWith(
        'quote-id',
        {
          includeVat: false,
          taxExemptReason: 'Embassy',
          vatAmount: 0,
          grandTotal: 900,
        },
        accountant,
        session,
      );
    });

    it('puts VAT back when the exemption is removed', async () => {
      const { service, quotationRepository } = build({
        ...draft,
        includeVat: false,
      });

      await service.setVatExemption('QT-1', { exempt: false }, accountant);

      expect(quotationRepository.updateDraftQuotation).toHaveBeenCalledWith(
        'quote-id',
        expect.objectContaining({
          includeVat: true,
          vatAmount: 63,
          grandTotal: 963,
        }),
        accountant,
        expect.anything(),
      );
    });

    it('refuses a user without exempt-vat:quotation (403)', async () => {
      const { service, quotationRepository } = build();

      await expect(
        service.setVatExemption('QT-1', { exempt: true, reason: 'x' }, {
          role: 'SAL',
          permissions: ['update:quotation'],
        } as any),
      ).rejects.toMatchObject({ resultCode: '4030', status: 403 });
      expect(quotationRepository.updateDraftQuotation).not.toHaveBeenCalled();
    });

    it('refuses a quotation that is not a draft (409)', async () => {
      const { service } = build({
        ...draft,
        status: EQuotationStatus.PENDING_APPROVAL,
      });

      await expect(
        service.setVatExemption(
          'QT-1',
          { exempt: true, reason: 'x' },
          accountant,
        ),
      ).rejects.toMatchObject({ resultCode: '4090', status: 409 });
    });

    it('requires a reason to exempt', async () => {
      const { service } = build();

      await expect(
        service.setVatExemption('QT-1', { exempt: true }, accountant),
      ).rejects.toMatchObject({ resultCode: '4001' });
    });
  });

  it('keeps an approved VAT exemption when a draft is edited without VAT fields', async () => {
    const session = createSession();
    const service = new QuotationService(
      { startSession: jest.fn().mockResolvedValue(session) } as any,
      {
        updateDraftQuotation: jest.fn().mockResolvedValue({ _id: 'quote-id' }),
      } as any,
      {
        getWorkOrderByNo: jest.fn().mockResolvedValue({
          workOrderNo: 'WO-1',
          status: EWorkOrderStatus.WAITING_QUOTATION,
        }),
      } as any,
      {} as any,
      {} as any,
      {
        hasPendingAdditionalProblems: jest.fn().mockResolvedValue(false),
      } as any,
    );
    jest.spyOn(service, 'getQuotationByNo').mockResolvedValue({
      id: 'quote-id',
      status: EQuotationStatus.DRAFT,
      includeVat: false,
      taxExemptReason: 'Embassy',
      workOrder: { id: 'wo-id', workOrderNo: 'WO-1' },
    } as any);
    const prepare = jest
      .spyOn(service as any, 'prepareQuotation')
      .mockResolvedValue({ items: [] });
    const sales = { role: 'SAL', permissions: ['update:quotation'] } as any;

    await service.updateQuotation(
      'QT-1',
      { workOrderId: 'wo-id', items: [] } as any,
      sales,
    );

    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        includeVat: false,
        taxExemptReason: 'Embassy',
      }),
      sales,
      true,
    );
  });
});
