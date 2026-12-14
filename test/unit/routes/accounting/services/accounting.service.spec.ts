import { AccountingService } from 'src/routes/accounting/services/accounting.service';

describe('AccountingService journal controls', () => {
  const accountant = { role: 'ACC', publicId: 'accountant-1' } as any;
  const mechanic = { role: 'MEC', publicId: 'mechanic-1' } as any;

  function createService(matchedCount = 1) {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn(),
    };
    const repository = {
      startSession: jest.fn().mockResolvedValue(session),
      getSettings: jest
        .fn()
        .mockResolvedValue({ startAt: new Date('2026-01-01T00:00:00Z') }),
      getTaxInvoiceProfile: jest.fn().mockResolvedValue(null),
      saveTaxInvoiceProfile: jest
        .fn()
        .mockImplementation(async (profile, updatedBy) => ({
          ...profile,
          updatedBy,
        })),
      getPeriod: jest.fn().mockResolvedValue(null),
      createExpenseVoucher: jest.fn(),
      listExpenseVouchers: jest.fn().mockResolvedValue([]),
      findExpenseVoucher: jest.fn(),
      findExpenseByIdempotencyKey: jest.fn().mockResolvedValue(null),
      approveExpenseVoucher: jest.fn(),
      rejectExpenseVoucher: jest.fn(),
      findExpenseByPaymentIdempotencyKey: jest.fn().mockResolvedValue(null),
      addExpensePayment: jest.fn(),
      activate: jest.fn().mockResolvedValue({ startAt: new Date() }),
      findBySource: jest.fn().mockResolvedValue(null),
      findByIdempotencyKey: jest.fn().mockResolvedValue(null),
      ensureDefaultAccounts: jest.fn(),
      findAccounts: jest
        .fn()
        .mockResolvedValue([{ code: '1000' }, { code: '3100' }]),
      lockOpenPeriod: jest.fn().mockResolvedValue({ matchedCount }),
      post: jest.fn().mockResolvedValue({ sourceType: 'MANUAL' }),
    };
    const documentNo = { generate: jest.fn().mockResolvedValue('EV-1') };
    return {
      service: new AccountingService(
        repository as any,
        undefined,
        undefined,
        documentNo as any,
      ),
      repository,
      documentNo,
    };
  }

  it('rejects a journal whose debit and credit differ', async () => {
    const { service, repository } = createService();
    await expect(
      service.postManual(
        {
          idempotencyKey: '11111111-1111-4111-8111-111111111111',
          date: '2026-11-15',
          description: 'Opening balance',
          lines: [
            { accountCode: '1000', debit: 100, credit: 0 },
            { accountCode: '3100', debit: 0, credit: 90 },
          ],
        },
        accountant,
      ),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(repository.post).not.toHaveBeenCalled();
  });

  it('rejects posting into a closed period', async () => {
    const { service, repository } = createService(0);
    await expect(
      service.postManual(
        {
          idempotencyKey: '11111111-1111-4111-8111-111111111111',
          date: '2026-11-15',
          description: 'Opening balance',
          lines: [
            { accountCode: '1000', debit: 100, credit: 0 },
            { accountCode: '3100', debit: 0, credit: 100 },
          ],
        },
        accountant,
      ),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(repository.post).not.toHaveBeenCalled();
  });

  it('does not let a mechanic post an accounting entry', async () => {
    const { service, repository } = createService();
    await expect(
      service.postManual(
        {
          idempotencyKey: '11111111-1111-4111-8111-111111111111',
          date: '2026-11-15',
          description: 'Opening balance',
          lines: [
            { accountCode: '1000', debit: 100, credit: 0 },
            { accountCode: '3100', debit: 0, credit: 100 },
          ],
        },
        mechanic,
      ),
    ).rejects.toMatchObject({ resultCode: '4030' });
    expect(repository.post).not.toHaveBeenCalled();
  });

  it('replays a manual journal with the same key without posting twice', async () => {
    const { service, repository } = createService();
    const existing = {
      sourceType: 'MANUAL',
      createdBy: accountant.publicId,
      date: new Date('2026-11-15T12:00:00+07:00'),
      description: 'Adjustment',
      lines: [
        { accountCode: '1000', debit: 100, credit: 0 },
        { accountCode: '3100', debit: 0, credit: 100 },
      ],
    };
    repository.findByIdempotencyKey.mockResolvedValue(existing);

    const result = await service.postManual(
      {
        idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
        date: '2026-11-15',
        description: 'Adjustment',
        lines: [
          { accountCode: '1000', debit: 100, credit: 0 },
          { accountCode: '3100', debit: 0, credit: 100 },
        ],
      },
      accountant,
    );

    expect(result).toBe(existing);
    expect(repository.post).not.toHaveBeenCalled();
  });

  it('lets an admin view accounting but reserves manual posting for ACC', async () => {
    const { service, repository } = createService();
    const admin = { role: 'ADM', publicId: 'admin-1' } as any;
    await expect(service.settings(admin)).resolves.toBeTruthy();
    await expect(
      service.postManual(
        {
          idempotencyKey: '11111111-1111-4111-8111-111111111111',
          date: '2026-11-15',
          description: 'Adjustment',
          lines: [
            { accountCode: '1000', debit: 100, credit: 0 },
            { accountCode: '3100', debit: 0, credit: 100 },
          ],
        },
        admin,
      ),
    ).rejects.toMatchObject({ resultCode: '4030' });
    expect(repository.post).not.toHaveBeenCalled();
  });

  it('lets only ACC manage the seller profile and trims saved values', async () => {
    const { service, repository } = createService();
    const result = await service.saveTaxInvoiceProfile(
      {
        sellerName: '  Workshop Co., Ltd.  ',
        taxId: '1234567890123',
        branchNo: '00000',
        address: '  Registered address  ',
        phone: '  021234567  ',
      } as any,
      accountant,
    );

    expect(repository.saveTaxInvoiceProfile).toHaveBeenCalledWith(
      {
        sellerName: 'Workshop Co., Ltd.',
        taxId: '1234567890123',
        branchNo: '00000',
        address: 'Registered address',
        phone: '021234567',
      },
      accountant.publicId,
    );
    expect(result.sellerName).toBe('Workshop Co., Ltd.');
    await expect(
      service.saveTaxInvoiceProfile(
        {
          sellerName: 'Workshop',
          taxId: '1234567890123',
          branchNo: '00000',
          address: 'Address',
        } as any,
        { role: 'ADM', publicId: 'admin-1' } as any,
      ),
    ).rejects.toMatchObject({ resultCode: '4030' });
  });

  it('creates an expense voucher with exclusive VAT and waits for manager approval', async () => {
    const { service, repository, documentNo } = createService();
    repository.findAccounts.mockResolvedValue([
      { code: '6100', type: 'EXPENSE' },
    ]);
    const saved = {
      expenseNo: 'EV-1',
      amountBeforeVat: 1000,
      vatAmount: 70,
      netAmount: 1070,
      approvalStatus: 'PENDING',
      paymentStatus: 'UNPAID',
    };
    repository.createExpenseVoucher.mockResolvedValue({
      toObject: () => saved,
    });

    const result = await service.createExpense(
      {
        idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
        expenseDate: '2026-11-30T12:00:00+07:00',
        description: 'Office supplies',
        payeeName: 'Supplier',
        expenseAccountCode: '6100',
        amountBeforeVat: 1000,
        includeVat: true,
      } as any,
      accountant,
    );

    expect(documentNo.generate).toHaveBeenCalledWith('EXPENSE');
    expect(repository.createExpenseVoucher).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
        amountBeforeVat: 1000,
        vatAmount: 70,
        netAmount: 1070,
        approvalStatus: 'PENDING',
        paymentStatus: 'UNPAID',
      }),
    );
    expect(result).toEqual(saved);
    expect(repository.post).not.toHaveBeenCalled();
  });

  it('replays expense creation with the same key and payload without creating another voucher', async () => {
    const { service, repository, documentNo } = createService();
    const request = {
      idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
      expenseDate: '2026-11-30T12:00:00+07:00',
      description: 'Office supplies',
      payeeName: 'Supplier',
      expenseAccountCode: '6100',
      amountBeforeVat: 1000,
      includeVat: true,
    };
    const existing = {
      ...request,
      expenseDate: new Date(request.expenseDate),
      createdBy: accountant.publicId,
      amountBeforeVat: 1000,
      supplierInvoiceNo: undefined,
      supportingDocumentRef: undefined,
      taxExemptReason: undefined,
    };
    repository.findExpenseByIdempotencyKey.mockResolvedValue(existing);

    await expect(
      service.createExpense(request as any, accountant),
    ).resolves.toBe(existing);
    expect(repository.createExpenseVoucher).not.toHaveBeenCalled();
    expect(documentNo.generate).not.toHaveBeenCalled();
  });

  it('rejects reuse of an expense idempotency key with a different payload', async () => {
    const { service, repository } = createService();
    repository.findExpenseByIdempotencyKey.mockResolvedValue({
      createdBy: accountant.publicId,
      expenseDate: new Date('2026-11-30T12:00:00+07:00'),
      description: 'Office supplies',
      payeeName: 'Supplier',
      expenseAccountCode: '6100',
      supplierInvoiceNo: undefined,
      supportingDocumentRef: undefined,
      amountBeforeVat: 1000,
      includeVat: true,
      taxExemptReason: undefined,
    });

    await expect(
      service.createExpense(
        {
          idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
          expenseDate: '2026-11-30T12:00:00+07:00',
          description: 'Office supplies',
          payeeName: 'Supplier',
          expenseAccountCode: '6100',
          amountBeforeVat: 1200,
          includeVat: true,
        } as any,
        accountant,
      ),
    ).rejects.toMatchObject({ resultCode: '4090' });
    expect(repository.createExpenseVoucher).not.toHaveBeenCalled();
  });

  it('prevents the expense creator from approving their own voucher', async () => {
    const { service, repository } = createService();
    repository.findExpenseVoucher.mockResolvedValue({
      _id: 'expense-id',
      createdBy: 'manager-1',
      approvalStatus: 'PENDING',
    });

    await expect(
      service.approveExpense('507f1f77bcf86cd799439011', {}, {
        role: 'MNG',
        publicId: 'manager-1',
      } as any),
    ).rejects.toMatchObject({ resultCode: '4030' });
    expect(repository.approveExpenseVoucher).not.toHaveBeenCalled();
    expect(repository.post).not.toHaveBeenCalled();
  });

  it('posts approved expenses to expense, input VAT, and payable accounts', async () => {
    const { service, repository } = createService();
    repository.findExpenseVoucher.mockResolvedValue({
      _id: '507f1f77bcf86cd799439011',
      expenseNo: 'EV-1',
      expenseDate: new Date('2026-11-30T12:00:00+07:00'),
      description: 'Office supplies',
      expenseAccountCode: '6100',
      amountBeforeVat: 1000,
      vatAmount: 70,
      netAmount: 1070,
      createdBy: 'accountant-1',
      approvalStatus: 'PENDING',
    });
    repository.approveExpenseVoucher.mockResolvedValue({
      approvalStatus: 'APPROVED',
    });
    repository.findAccounts.mockResolvedValue([
      { code: '6100' },
      { code: '1180' },
      { code: '2100' },
    ]);

    await service.approveExpense(
      '507f1f77bcf86cd799439011',
      { note: 'Verified' } as any,
      {
        role: 'MNG',
        publicId: 'manager-1',
      } as any,
    );

    expect(repository.approveExpenseVoucher).toHaveBeenCalledWith(
      '507f1f77bcf86cd799439011',
      'manager-1',
      'Verified',
      expect.anything(),
    );
    expect(repository.post).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceType: 'EXPENSE',
        sourceId: 'EV-1',
        lines: [
          { accountCode: '6100', debit: 1000, credit: 0 },
          { accountCode: '1180', debit: 70, credit: 0 },
          { accountCode: '2100', debit: 0, credit: 1070 },
        ],
      }),
      expect.anything(),
    );
  });

  it('records partial expense payments separately from the expense and protects retries', async () => {
    const { service, repository, documentNo } = createService();
    const expenseId = '507f1f77bcf86cd799439011';
    repository.findExpenseVoucher.mockResolvedValue({
      _id: expenseId,
      expenseNo: 'EV-1',
      netAmount: 100,
      paidAmount: 0,
      approvalStatus: 'APPROVED',
    });
    repository.addExpensePayment.mockResolvedValue({
      _id: expenseId,
      paidAmount: 40,
      paymentStatus: 'PARTIALLY_PAID',
    });
    repository.findAccounts.mockResolvedValue([
      { code: '2100' },
      { code: '1100' },
    ]);
    documentNo.generate.mockResolvedValue('PV-1');
    const request = {
      idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
      amount: 40,
      method: 'TRANSFER',
      reference: 'BANK-REF-1',
    };

    await service.payExpense(expenseId, request as any, accountant);

    expect(repository.addExpensePayment).toHaveBeenCalledWith(
      expenseId,
      expect.objectContaining({
        paymentNo: 'PV-1',
        idempotencyKey: request.idempotencyKey,
        amount: 40,
        method: 'TRANSFER',
        reference: 'BANK-REF-1',
      }),
      40,
      'PARTIALLY_PAID',
      expect.anything(),
    );
    expect(repository.post).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceType: 'EXPENSE_PAYMENT',
        sourceId: 'PV-1',
        lines: [
          { accountCode: '2100', debit: 40, credit: 0 },
          { accountCode: '1100', debit: 0, credit: 40 },
        ],
      }),
      expect.anything(),
    );

    const existing = {
      _id: expenseId,
      payments: [
        {
          idempotencyKey: request.idempotencyKey,
          amount: 40,
          method: 'TRANSFER',
          reference: 'BANK-REF-1',
        },
      ],
    };
    repository.findExpenseByPaymentIdempotencyKey.mockResolvedValue(existing);
    const replay = await service.payExpense(
      expenseId,
      request as any,
      accountant,
    );
    expect(replay).toBe(existing);
    expect(repository.startSession).toHaveBeenCalledTimes(1);
  });

  it('skips source documents before accounting activation', async () => {
    const { service, repository } = createService();
    repository.getSettings.mockResolvedValue(null);
    const result = await service.postSource({
      date: new Date(),
      description: 'Invoice IV-1',
      sourceType: 'INVOICE',
      sourceId: 'IV-1',
      createdBy: 'staff-1',
      lines: [
        { accountCode: '1000', debit: 100, credit: 0 },
        { accountCode: '3100', debit: 0, credit: 100 },
      ],
    });
    expect(result).toEqual({
      skipped: true,
      reason: 'BEFORE_ACCOUNTING_START',
    });
    expect(repository.post).not.toHaveBeenCalled();
  });

  it('returns the existing source journal after a concurrent duplicate post', async () => {
    const { service, repository } = createService();
    const existing = { sourceType: 'INVOICE_PAYMENT', sourceId: 'PM-1' };
    repository.findBySource
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(existing);
    repository.post.mockRejectedValue({ code: 11000 });

    await expect(
      service.postSource({
        date: new Date('2026-11-15T00:00:00Z'),
        description: 'Payment PM-1',
        sourceType: 'INVOICE_PAYMENT',
        sourceId: 'PM-1',
        createdBy: 'accountant-1',
        lines: [
          { accountCode: '1000', debit: 10, credit: 0 },
          { accountCode: '1200', debit: 0, credit: 10 },
        ],
      }),
    ).resolves.toBe(existing);
  });

  it('allows voiding a pre-activation invoice without a reversal journal', async () => {
    const { service, repository } = createService();
    const result = await service.reverseSource(
      'INVOICE',
      'IV-OLD',
      new Date(),
      accountant,
      undefined,
      new Date('2025-12-31T00:00:00Z'),
    );
    expect(result).toEqual({
      skipped: true,
      reason: 'BEFORE_ACCOUNTING_START',
    });
    expect(repository.post).not.toHaveBeenCalled();
  });

  it('activates with a balanced opening journal in one transaction', async () => {
    const { service, repository } = createService();
    repository.getSettings
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ startAt: new Date('2026-01-01T00:00:00Z') });
    await service.activate(
      {
        openingLines: [
          { accountCode: '1000', debit: 100, credit: 0 },
          { accountCode: '3100', debit: 0, credit: 100 },
        ],
      },
      accountant,
    );
    expect(repository.activate).toHaveBeenCalledTimes(1);
    expect(repository.post).toHaveBeenCalledWith(
      expect.objectContaining({ sourceType: 'OPENING', sourceId: 'OPENING' }),
      expect.anything(),
    );
  });
});
