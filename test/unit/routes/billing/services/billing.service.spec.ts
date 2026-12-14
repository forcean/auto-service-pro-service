jest.mock('src/repository/invoice/invoice.repository', () => ({
  InvoiceRepository: class InvoiceRepository {},
}));
jest.mock('src/repository/work-order/work-order.repository', () => ({
  WorkOrderRepository: class WorkOrderRepository {},
}));
jest.mock('src/repository/part-issue/part-issue.repository', () => ({
  PartIssueRepository: class PartIssueRepository {},
}));
jest.mock('src/repository/service-history/service-history.repository', () => ({
  ServiceHistoryRepository: class ServiceHistoryRepository {},
}));
jest.mock(
  'src/repository/work-order-payment/work-order-payment.repository',
  () => ({
    WorkOrderPaymentRepository: class WorkOrderPaymentRepository {},
  }),
);
jest.mock('src/repository/customer-credit/customer-credit.repository', () => ({
  CustomerCreditRepository: class CustomerCreditRepository {},
}));
jest.mock('src/repository/customer/customer.repository', () => ({
  CustomerRepository: class CustomerRepository {},
}));
jest.mock('src/routes/quotation/services/quotation.service', () => ({
  QuotationService: class QuotationService {},
}));
jest.mock('src/routes/work-order/services/work-order.service', () => ({
  WorkOrderService: class WorkOrderService {},
}));
jest.mock('src/routes/task/services/task.service', () => ({
  TaskService: class TaskService {},
}));
jest.mock('src/common/services/document-no.service', () => ({
  DocumentNoService: class DocumentNoService {},
}));

import { BillingService } from 'src/routes/billing/services/billing.service';

describe('BillingService work-order payments', () => {
  const createService = () => {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const connection = {
      startSession: jest.fn().mockResolvedValue(session),
    };
    const invoiceRepository = {
      findById: jest.fn(),
      addPayment: jest.fn(),
      addRefund: jest.fn(),
      findRefundByIdempotencyKey: jest.fn().mockResolvedValue(null),
      voidInvoice: jest.fn(),
      findByWorkOrderId: jest.fn().mockResolvedValue(null),
      findByWorkOrderNo: jest.fn().mockResolvedValue(null),
      findActiveByWorkOrders: jest.fn().mockResolvedValue([]),
      findVoidedByWorkOrderId: jest.fn().mockResolvedValue(null),
      findVoidedByWorkOrderNo: jest.fn().mockResolvedValue(null),
      reissueVoided: jest.fn(),
      findPaymentByNo: jest.fn().mockResolvedValue(null),
      findPaymentByIdempotencyKey: jest.fn().mockResolvedValue(null),
      findPaymentsPaginated: jest.fn(),
      getPaymentsSummary: jest.fn(),
      create: jest.fn(),
    };
    const workOrderService = {
      getWorkOrderByNo: jest.fn(),
      getWorkOrderById: jest.fn(),
      updateInvoice: jest.fn(),
    };
    const workOrderRepository = {
      findBillingCandidates: jest.fn().mockResolvedValue([]),
    };
    const partIssueRepository = {
      getPartIssueByWorkOrderNo: jest.fn().mockResolvedValue([]),
      getPartIssuesByWorkOrderNos: jest.fn().mockResolvedValue([]),
    };
    const quotationService = {
      getQuotationById: jest.fn(),
      getQuotationsByIds: jest.fn().mockResolvedValue(new Map()),
    };
    const taskService = {
      getTasksByWorkOrderNo: jest.fn(),
      getTasksByWorkOrderNos: jest.fn().mockResolvedValue([]),
    };
    const workOrderPaymentRepository = {
      create: jest.fn(),
      findByPaymentNo: jest.fn(),
      findByIdempotencyKey: jest.fn().mockResolvedValue(null),
      findPaymentsPaginated: jest.fn(),
      getPaymentsSummary: jest.fn(),
      addRefund: jest.fn(),
      findByRefundIdempotencyKey: jest.fn().mockResolvedValue(null),
      findByCreditTransferIdempotencyKey: jest.fn().mockResolvedValue(null),
      findAvailableByWorkOrderNo: jest.fn().mockResolvedValue([]),
      allocateAmount: jest.fn().mockResolvedValue({}),
      releaseAllocatedAmount: jest.fn().mockResolvedValue({}),
      addCreditTransfer: jest.fn(),
    };
    const customerCreditRepository = {
      create: jest.fn(),
      findAvailableByCustomerId: jest.fn().mockResolvedValue([]),
      allocateAmount: jest.fn().mockResolvedValue({}),
      releaseAllocation: jest.fn().mockResolvedValue({}),
    };
    const customerRepository = {
      ensureLegacyBackfill: jest.fn().mockResolvedValue(undefined),
    };
    const documentNoService = {
      generate: jest.fn().mockResolvedValue('PAY-1'),
    };
    const accountingService = {
      postSource: jest.fn().mockResolvedValue({}),
      reverseSource: jest.fn().mockResolvedValue({}),
      getTaxInvoiceProfileForDocument: jest.fn().mockResolvedValue(null),
    };
    const usersRepository = {
      findDisplayNamesByPublicIds: jest.fn().mockResolvedValue(new Map()),
    };
    const service = new BillingService(
      connection as any,
      invoiceRepository as any,
      workOrderRepository as any,
      partIssueRepository as any,
      {} as any,
      workOrderPaymentRepository as any,
      quotationService as any,
      workOrderService as any,
      taskService as any,
      documentNoService as any,
      customerCreditRepository as any,
      customerRepository as any,
      accountingService as any,
      usersRepository as any,
    );
    return {
      service,
      connection,
      session,
      invoiceRepository,
      workOrderService,
      workOrderRepository,
      partIssueRepository,
      quotationService,
      taskService,
      workOrderPaymentRepository,
      documentNoService,
      customerCreditRepository,
      customerRepository,
      accountingService,
      usersRepository,
    };
  };

  it('lists invoice audit events newest first with the actor name', async () => {
    const { service, invoiceRepository, usersRepository } = createService();
    invoiceRepository.findById.mockResolvedValue({
      _id: 'inv-1',
      auditEvents: [
        {
          action: 'ISSUED',
          performedBy: 'u-1',
          occurredAt: new Date('2026-12-01T09:00:00Z'),
        },
        {
          action: 'PAYMENT_RECEIVED',
          performedBy: 'u-2',
          occurredAt: new Date('2026-12-02T09:00:00Z'),
        },
        {
          action: 'REFUNDED',
          performedBy: 'u-1',
          occurredAt: new Date('2026-12-03T09:00:00Z'),
        },
        {
          action: 'PREPAYMENT_APPLIED',
          occurredAt: new Date('2026-12-01T09:00:01Z'),
        },
      ],
    });
    usersRepository.findDisplayNamesByPublicIds.mockResolvedValue(
      new Map([['u-1', 'สมชาย ใจดี']]),
    );

    const events = await service.getAuditEvents('inv-1');

    expect(usersRepository.findDisplayNamesByPublicIds).toHaveBeenCalledTimes(
      1,
    );
    expect(usersRepository.findDisplayNamesByPublicIds).toHaveBeenCalledWith([
      'u-1',
      'u-2',
    ]);
    expect(events.map((event) => event.action)).toEqual([
      'REFUNDED',
      'PAYMENT_RECEIVED',
      'PREPAYMENT_APPLIED',
      'ISSUED',
    ]);
    expect(events[0].performedByName).toBe('สมชาย ใจดี');
    expect(events[1].performedByName).toBeUndefined();
    expect(events[2].performedByName).toBeUndefined();
  });

  it('refuses audit events for an unknown invoice', async () => {
    const { service, invoiceRepository } = createService();
    invoiceRepository.findById.mockResolvedValue(null);

    await expect(service.getAuditEvents('missing')).rejects.toMatchObject({
      resultCode: '4040',
    });
  });

  it('replays an invoice payment without writing a second payment', async () => {
    const { service, invoiceRepository } = createService();
    const existing = {
      _id: 'invoice-id',
      payments: [
        {
          paymentNo: 'PAY-1',
          idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
          amount: 250,
          method: 'CASH',
        },
      ],
    };
    invoiceRepository.findPaymentByIdempotencyKey.mockResolvedValue(existing);

    const result = await service.receivePayment(
      'invoice-id',
      {
        idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
        amount: 250,
        method: 'CASH',
      } as any,
      { publicId: 'staff-1' } as any,
    );

    expect(result).toBe(existing);
    expect(invoiceRepository.findById).not.toHaveBeenCalled();
    expect(invoiceRepository.addPayment).not.toHaveBeenCalled();
  });

  it('rejects an invoice payment idempotency key reused with a different amount', async () => {
    const { service, invoiceRepository } = createService();
    invoiceRepository.findPaymentByIdempotencyKey.mockResolvedValue({
      _id: 'invoice-id',
      payments: [
        {
          idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
          amount: 250,
          method: 'CASH',
        },
      ],
    });

    await expect(
      service.receivePayment(
        'invoice-id',
        {
          idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
          amount: 300,
          method: 'CASH',
        } as any,
        { publicId: 'staff-1' } as any,
      ),
    ).rejects.toThrow('Business Exception');
  });

  it('replays a work-order prepayment without creating another payment', async () => {
    const { service, workOrderPaymentRepository, workOrderService } =
      createService();
    const existing = {
      paymentNo: 'PAY-1',
      workOrderNo: 'WO-1',
      type: 'DEPOSIT',
      amount: 250,
      method: 'CASH',
      isDeleted: false,
    };
    workOrderPaymentRepository.findByIdempotencyKey.mockResolvedValue(existing);

    const result = await service.recordWorkOrderPayment(
      'WO-1',
      {
        idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
        amount: 250,
        method: 'CASH',
        type: 'DEPOSIT',
      } as any,
      { publicId: 'staff-1' } as any,
    );

    expect(result).toBe(existing);
    expect(workOrderService.getWorkOrderByNo).not.toHaveBeenCalled();
    expect(workOrderPaymentRepository.create).not.toHaveBeenCalled();
  });

  it('replays an invoice refund without opening a transaction', async () => {
    const { service, connection, invoiceRepository } = createService();
    const existing = {
      _id: 'invoice-id',
      refunds: [
        {
          idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
          amount: 50,
          method: 'CASH',
          reason: 'Duplicate',
        },
      ],
    };
    invoiceRepository.findRefundByIdempotencyKey.mockResolvedValue(existing);

    const result = await service.refundPayment(
      'invoice-id',
      {
        idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
        amount: 50,
        method: 'CASH',
        reason: 'Duplicate',
      } as any,
      { publicId: 'staff-1' } as any,
    );

    expect(result).toBe(existing);
    expect(connection.startSession).not.toHaveBeenCalled();
  });

  it('replays a prepayment refund without opening a transaction', async () => {
    const { service, connection, workOrderPaymentRepository } = createService();
    const existing = {
      workOrderNo: 'WO-1',
      paymentNo: 'PAY-1',
      refunds: [
        {
          idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
          amount: 50,
          method: 'CASH',
          reason: 'Duplicate',
        },
      ],
    };
    workOrderPaymentRepository.findByRefundIdempotencyKey.mockResolvedValue(
      existing,
    );

    const result = await service.refundWorkOrderPrepayment(
      'WO-1',
      'PAY-1',
      {
        idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
        amount: 50,
        method: 'CASH',
        reason: 'Duplicate',
      } as any,
      { publicId: 'staff-1' } as any,
    );

    expect(result).toBe(existing);
    expect(connection.startSession).not.toHaveBeenCalled();
  });

  it('replays a customer-credit transfer without opening a transaction', async () => {
    const { service, connection, workOrderPaymentRepository } = createService();
    const existing = {
      workOrderNo: 'WO-1',
      paymentNo: 'PAY-1',
      creditTransfers: [
        {
          idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
          amount: 75,
        },
      ],
    };
    workOrderPaymentRepository.findByCreditTransferIdempotencyKey.mockResolvedValue(
      existing,
    );

    const result = await service.carryWorkOrderPrepaymentToCustomerCredit(
      'WO-1',
      'PAY-1',
      {
        idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
        amount: 75,
      } as any,
      { publicId: 'staff-1' } as any,
    );

    expect(result).toBe(existing);
    expect(connection.startSession).not.toHaveBeenCalled();
  });

  it('marks a work order ready to invoice when a revised quotation repeats the same part', async () => {
    const {
      service,
      workOrderRepository,
      taskService,
      quotationService,
      partIssueRepository,
    } = createService();
    workOrderRepository.findBillingCandidates.mockResolvedValue([
      {
        _id: { toString: () => 'work-order-id' },
        workOrderNo: 'WO-1',
        currentQuotationId: 'quote-id',
        status: 'READY_DELIVERY',
      },
    ]);
    taskService.getTasksByWorkOrderNos.mockResolvedValue([
      { workOrderNo: 'WO-1', status: 'FINISHED' },
    ]);
    quotationService.getQuotationsByIds.mockResolvedValue(
      new Map([
        [
          'quote-id',
          {
            status: 'APPROVED',
            items: [
              { itemType: 'PART', productId: 'part-id', quantity: 1 },
              { itemType: 'PART', productId: 'part-id', quantity: 1 },
            ],
          },
        ],
      ]),
    );
    partIssueRepository.getPartIssuesByWorkOrderNos.mockResolvedValue([
      {
        workOrderNo: 'WO-1',
        status: 'ISSUED',
        issueNo: 'PI-1',
        items: [{ productId: 'part-id', issuedQty: 2 }],
      },
    ]);

    const [candidate] = await service.getReadyToInvoiceWorkOrders();

    expect(candidate.canCreateInvoice).toBe(true);
    expect(candidate.blockers).toEqual([]);
  });

  it('loads the ready-to-invoice lookups once for the whole list (F-058)', async () => {
    const {
      service,
      workOrderRepository,
      invoiceRepository,
      taskService,
      quotationService,
      partIssueRepository,
    } = createService();
    workOrderRepository.findBillingCandidates.mockResolvedValue([
      {
        _id: { toString: () => 'wo-1' },
        workOrderNo: 'WO-1',
        currentQuotationId: 'quote-1',
      },
      {
        _id: { toString: () => 'wo-2' },
        workOrderNo: 'WO-2',
        currentQuotationId: 'missing-quote',
      },
      { _id: { toString: () => 'wo-3' }, workOrderNo: 'WO-3' },
    ]);
    invoiceRepository.findActiveByWorkOrders.mockResolvedValue([
      { workOrderNo: 'WO-1' },
    ]);
    taskService.getTasksByWorkOrderNos.mockResolvedValue([
      { workOrderNo: 'WO-1', status: 'FINISHED' },
      { workOrderNo: 'WO-2', status: 'IN_PROGRESS' },
    ]);
    quotationService.getQuotationsByIds.mockResolvedValue(
      new Map([['quote-1', { status: 'APPROVED', items: [] }]]),
    );

    const result = await service.getReadyToInvoiceWorkOrders();

    expect(result.map((candidate) => candidate.blockers as string[])).toEqual([
      ['INVOICE_ALREADY_EXISTS'],
      ['TASKS_NOT_FINISHED', 'QUOTATION_NOT_FOUND'],
      ['NO_TASKS', 'NO_QUOTATION'],
    ]);
    expect(invoiceRepository.findActiveByWorkOrders).toHaveBeenCalledTimes(1);
    expect(taskService.getTasksByWorkOrderNos).toHaveBeenCalledWith([
      'WO-1',
      'WO-2',
      'WO-3',
    ]);
    expect(quotationService.getQuotationsByIds).toHaveBeenCalledWith([
      'quote-1',
      'missing-quote',
    ]);
    expect(
      partIssueRepository.getPartIssuesByWorkOrderNos,
    ).toHaveBeenCalledTimes(1);
    expect(taskService.getTasksByWorkOrderNo).not.toHaveBeenCalled();
  });

  it('limits invoice refunds to direct invoice payments, excluding applied credit and deposits', async () => {
    const { service, invoiceRepository } = createService();
    invoiceRepository.findById.mockResolvedValue({
      _id: 'invoice-id',
      grandTotal: 1000,
      paidAmount: 1000,
      refundedAmount: 0,
      payments: [],
      appliedPrepayments: [{ amount: 600 }],
      appliedCustomerCredits: [{ amount: 400 }],
    });

    await expect(
      service.refundPayment(
        'invoice-id',
        { amount: 100, reason: 'Refund' } as any,
        {
          publicId: 'staff-1',
        } as any,
      ),
    ).rejects.toThrow('Business Exception');

    expect(invoiceRepository.addRefund).not.toHaveBeenCalled();
  });

  it('does not label the invoice printout as a tax invoice before seller tax details are configured', async () => {
    const { service, invoiceRepository } = createService();
    invoiceRepository.findById.mockResolvedValue({
      invoiceNo: 'INV-1',
      createdAt: new Date('2026-12-04T02:00:00Z'),
      status: 'ISSUED',
      items: [],
      partTotal: 0,
      laborTotal: 0,
      serviceTotal: 0,
      discountAmount: 0,
      vatAmount: 0,
      grandTotal: 0,
      paidAmount: 0,
      billingParty: { name: 'Customer Name', address: 'Customer Address' },
      payments: [],
      appliedPrepayments: [],
      appliedCustomerCredits: [],
    });

    const html = await service.getPrintableInvoice('invoice-id');

    expect(html).toContain('ใบแจ้งหนี้ (ไม่ใช่ใบกำกับภาษี)');
    expect(html).toContain('ยังไม่ได้ตั้งค่าข้อมูลผู้ขายสำหรับใบกำกับภาษี');
    expect(html).not.toContain('<h1>TAX INVOICE</h1>');
  });

  it('prints the configured seller identity on a tax invoice', async () => {
    const { service, invoiceRepository, accountingService } = createService();
    invoiceRepository.findById.mockResolvedValue({
      invoiceNo: 'INV-1',
      createdAt: new Date('2026-12-04T02:00:00Z'),
      status: 'ISSUED',
      items: [],
      partTotal: 0,
      laborTotal: 0,
      serviceTotal: 0,
      discountAmount: 0,
      vatAmount: 7,
      includeVat: true,
      taxPercent: 7,
      grandTotal: 107,
      paidAmount: 0,
      billingParty: { name: 'Customer Name', address: 'Customer Address' },
      payments: [],
      appliedPrepayments: [],
      appliedCustomerCredits: [],
    });
    accountingService.getTaxInvoiceProfileForDocument.mockResolvedValue({
      sellerName: 'Workshop Co., Ltd.',
      taxId: '1234567890123',
      branchNo: '00000',
      address: 'Registered address',
    });

    const html = await service.getPrintableInvoice('invoice-id');

    expect(html).toContain('<h1>TAX INVOICE</h1>');
    expect(html).toContain('Workshop Co., Ltd.');
    expect(html).toContain('เลขประจำตัวผู้เสียภาษี 1234567890123');
    expect(html).toContain('สำนักงานใหญ่');
  });

  it('releases prepayment and customer-credit allocations when voiding a credit-settled invoice', async () => {
    const {
      service,
      invoiceRepository,
      workOrderPaymentRepository,
      customerCreditRepository,
    } = createService();
    invoiceRepository.findById.mockResolvedValue({
      _id: { toString: () => 'invoice-id' },
      invoiceNo: 'INV-1',
      payments: [],
      refundedAmount: 0,
      appliedPrepayments: [{ paymentNo: 'PM-1', amount: 300 }],
      appliedCustomerCredits: [{ creditNo: 'CC-1', amount: 200 }],
    });
    invoiceRepository.voidInvoice.mockResolvedValue({ status: 'VOID' });

    await service.voidInvoice(
      'invoice-id',
      { reason: 'Correction' } as any,
      {
        publicId: 'staff-1',
      } as any,
    );

    expect(
      workOrderPaymentRepository.releaseAllocatedAmount,
    ).toHaveBeenCalledWith('PM-1', 300, expect.anything());
    expect(customerCreditRepository.releaseAllocation).toHaveBeenCalledWith(
      'CC-1',
      'invoice-id',
      200,
      expect.anything(),
    );
    expect(invoiceRepository.voidInvoice).toHaveBeenCalled();
  });

  it('does not fabricate an invoice payment receipt when settlement used only credit or prepayment', async () => {
    const { service, invoiceRepository } = createService();
    invoiceRepository.findById.mockResolvedValue({
      paidAmount: 500,
      payments: [],
      appliedPrepayments: [{ amount: 300 }],
      appliedCustomerCredits: [{ amount: 200 }],
    });

    await expect(service.getReceipt('invoice-id')).rejects.toThrow(
      'Business Exception',
    );
    expect(invoiceRepository.findPaymentByNo).not.toHaveBeenCalled();
  });

  it('includes and sorts work-order prepayments in the payment history', async () => {
    const { service, invoiceRepository, workOrderPaymentRepository } =
      createService();
    invoiceRepository.findPaymentsPaginated.mockResolvedValue({
      total: 1,
      data: [
        { paymentNo: 'PM-INVOICE', paidAt: new Date('2026-09-20T10:00:00Z') },
      ],
    });
    workOrderPaymentRepository.findPaymentsPaginated.mockResolvedValue({
      total: 1,
      data: [
        {
          paymentNo: 'PM-DEPOSIT',
          source: 'PREPAYMENT',
          prepaymentType: 'DEPOSIT',
          paidAt: new Date('2026-09-21T10:00:00Z'),
        },
      ],
    });

    const result = await service.listPayments({ page: 1, limit: 10 } as any);

    expect(result.total).toBe(2);
    expect(result.data.map((item: any) => item.paymentNo)).toEqual([
      'PM-DEPOSIT',
      'PM-INVOICE',
    ]);
    expect(result.data[0].source).toBe('PREPAYMENT');
  });

  it('names who received each payment, looking all receivers up at once', async () => {
    const {
      service,
      invoiceRepository,
      workOrderPaymentRepository,
      usersRepository,
    } = createService();
    invoiceRepository.findPaymentsPaginated.mockResolvedValue({
      total: 2,
      data: [
        {
          paymentNo: 'PM-1',
          receivedBy: 'u-1',
          paidAt: new Date('2026-09-20T10:00:00Z'),
        },
        {
          paymentNo: 'PM-2',
          receivedBy: 'u-gone',
          paidAt: new Date('2026-09-19T10:00:00Z'),
        },
      ],
    });
    workOrderPaymentRepository.findPaymentsPaginated.mockResolvedValue({
      total: 1,
      data: [
        {
          paymentNo: 'PM-3',
          source: 'PREPAYMENT',
          receivedBy: 'u-1',
          paidAt: new Date('2026-09-18T10:00:00Z'),
        },
      ],
    });
    usersRepository.findDisplayNamesByPublicIds.mockResolvedValue(
      new Map([['u-1', 'สมหญิง รับเงิน']]),
    );

    const result = await service.listPayments({ page: 1, limit: 10 } as any);

    expect(usersRepository.findDisplayNamesByPublicIds).toHaveBeenCalledTimes(
      1,
    );
    expect(usersRepository.findDisplayNamesByPublicIds).toHaveBeenCalledWith([
      'u-1',
      'u-gone',
    ]);
    expect(result.data.map((item: any) => item.receivedByName)).toEqual([
      'สมหญิง รับเงิน',
      undefined,
      'สมหญิง รับเงิน',
    ]);
  });

  it('adds work-order prepayments to payment summary totals and methods', async () => {
    const { service, invoiceRepository, workOrderPaymentRepository } =
      createService();
    invoiceRepository.getPaymentsSummary.mockResolvedValue({
      interval: 'day',
      totalAmount: 400,
      totalTransactions: 1,
      averagePeriodAmount: 400,
      latestPaymentAt: new Date('2026-09-20T10:00:00Z'),
      series: [{ period: '2026-09-20', amount: 400, transactions: 1 }],
      byMethod: [{ method: 'CASH', amount: 400, transactions: 1 }],
    });
    workOrderPaymentRepository.getPaymentsSummary.mockResolvedValue({
      interval: 'day',
      totalAmount: 600,
      totalTransactions: 2,
      averagePeriodAmount: 600,
      latestPaymentAt: new Date('2026-09-20T12:00:00Z'),
      series: [{ period: '2026-09-20', amount: 600, transactions: 2 }],
      byMethod: [{ method: 'CASH', amount: 600, transactions: 2 }],
    });

    const result = await service.getPaymentSummary({
      chartInterval: 'day',
    } as any);

    expect(result.totalAmount).toBe(1000);
    expect(result.totalTransactions).toBe(3);
    expect(result.series).toEqual([
      { period: '2026-09-20', amount: 1000, transactions: 3 },
    ]);
    expect(result.byMethod).toEqual([
      { method: 'CASH', amount: 1000, transactions: 3 },
    ]);
  });

  it('prints a receipt for a deposit received before an invoice exists', async () => {
    const {
      service,
      invoiceRepository,
      workOrderService,
      workOrderPaymentRepository,
    } = createService();
    invoiceRepository.findPaymentByNo.mockResolvedValue(null);
    workOrderPaymentRepository.findByPaymentNo.mockResolvedValue({
      paymentNo: 'PM-DEPOSIT',
      workOrderNo: 'WO-1',
      type: 'DEPOSIT',
      amount: 500,
      method: 'CASH',
      paidAt: new Date('2026-09-20T10:00:00Z'),
    });
    workOrderService.getWorkOrderByNo.mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO-1',
      vehicleId: { firstname: 'Test', lastname: 'Customer' },
    });

    const receipt = await service.getPaymentReceipt('PM-DEPOSIT');

    expect(receipt.invoiceNo).toBe('ก่อนออก Invoice');
    expect(receipt.billingParty.name).toBe('Test Customer');
    expect(receipt.payment.type).toBe('DEPOSIT');
  });

  it('does not accept a prepayment once the work order is ready for delivery', async () => {
    const {
      service,
      workOrderService,
      workOrderPaymentRepository,
      documentNoService,
    } = createService();
    workOrderService.getWorkOrderByNo.mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO202611170001',
      status: 'READY_DELIVERY',
    });

    await expect(
      service.recordWorkOrderPayment(
        'WO202611170001',
        { amount: 100, method: 'CASH', type: 'DEPOSIT' } as any,
        {} as any,
      ),
    ).rejects.toThrow('Business Exception');

    expect(workOrderPaymentRepository.create).not.toHaveBeenCalled();
    expect(documentNoService.generate).not.toHaveBeenCalled();
  });

  it('routes payments to the invoice after an invoice has been issued', async () => {
    const {
      service,
      invoiceRepository,
      workOrderService,
      workOrderPaymentRepository,
      documentNoService,
    } = createService();
    workOrderService.getWorkOrderByNo.mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO202611170001',
      status: 'IN_PROGRESS',
    });
    invoiceRepository.findByWorkOrderId.mockResolvedValue({
      _id: 'invoice-id',
    });

    await expect(
      service.recordWorkOrderPayment(
        'WO202611170001',
        { amount: 100, method: 'CASH', type: 'DEPOSIT' } as any,
        {} as any,
      ),
    ).rejects.toThrow('Business Exception');

    expect(workOrderPaymentRepository.create).not.toHaveBeenCalled();
    expect(documentNoService.generate).not.toHaveBeenCalled();
  });

  it('records a refund against only the unallocated prepayment surplus', async () => {
    const {
      service,
      invoiceRepository,
      workOrderService,
      workOrderPaymentRepository,
      documentNoService,
      session,
    } = createService();
    const user = { publicId: 'staff-1' };
    workOrderService.getWorkOrderByNo.mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
    });
    invoiceRepository.findByWorkOrderId.mockResolvedValue({
      invoiceNo: 'INV-1',
    });
    workOrderPaymentRepository.findByPaymentNo.mockResolvedValue({
      _id: { toString: () => 'payment-id' },
      amount: 1200,
      allocatedAmount: 1000,
      refundedAmount: 50,
      method: 'TRANSFER',
    });
    workOrderPaymentRepository.addRefund.mockResolvedValue({
      paymentNo: 'PAY-1',
      refundedAmount: 200,
    });
    documentNoService.generate.mockResolvedValue('REF-1');

    await service.refundWorkOrderPrepayment(
      'WO-1',
      'PAY-1',
      { amount: 150, method: undefined, reason: 'Excess prepayment' } as any,
      user as any,
    );

    expect(workOrderPaymentRepository.addRefund).toHaveBeenCalledWith(
      'payment-id',
      'WO-1',
      expect.objectContaining({
        amount: 150,
        method: 'TRANSFER',
        reason: 'Excess prepayment',
        refundNo: 'REF-1',
        invoiceNo: 'INV-1',
      }),
      user,
      session,
    );
    expect(session.endSession).toHaveBeenCalled();
  });

  it('rejects a refund that exceeds the remaining prepayment surplus', async () => {
    const {
      service,
      invoiceRepository,
      workOrderService,
      workOrderPaymentRepository,
    } = createService();
    workOrderService.getWorkOrderByNo.mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
    });
    invoiceRepository.findByWorkOrderId.mockResolvedValue({
      invoiceNo: 'INV-1',
    });
    workOrderPaymentRepository.findByPaymentNo.mockResolvedValue({
      _id: { toString: () => 'payment-id' },
      amount: 100,
      allocatedAmount: 90,
      refundedAmount: 5,
      method: 'CASH',
    });

    await expect(
      service.refundWorkOrderPrepayment(
        'WO-1',
        'PAY-1',
        { amount: 6, reason: 'Excess prepayment' } as any,
        {} as any,
      ),
    ).rejects.toThrow('Business Exception');

    expect(workOrderPaymentRepository.addRefund).not.toHaveBeenCalled();
  });

  it('converts remaining surplus to customer credit for the linked customer', async () => {
    const {
      service,
      invoiceRepository,
      workOrderService,
      workOrderPaymentRepository,
      customerCreditRepository,
      customerRepository,
      documentNoService,
      session,
    } = createService();
    const user = { publicId: 'staff-1' };
    workOrderService.getWorkOrderByNo.mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO-1',
      vehicleId: { customerId: { toString: () => 'customer-id' } },
    });
    invoiceRepository.findByWorkOrderNo.mockResolvedValue({
      invoiceNo: 'INV-1',
    });
    workOrderPaymentRepository.findByPaymentNo.mockResolvedValue({
      _id: { toString: () => 'payment-id' },
      amount: 1200,
      allocatedAmount: 1000,
      refundedAmount: 50,
      creditedAmount: 0,
    });
    customerCreditRepository.create.mockResolvedValue({ creditNo: 'CC-1' });
    workOrderPaymentRepository.addCreditTransfer.mockResolvedValue({
      paymentNo: 'PAY-1',
      creditedAmount: 150,
    });
    documentNoService.generate.mockResolvedValue('CC-1');

    const result = await service.carryWorkOrderPrepaymentToCustomerCredit(
      'WO-1',
      'PAY-1',
      { amount: 150 } as any,
      user as any,
    );

    expect(customerRepository.ensureLegacyBackfill).toHaveBeenCalled();
    expect(invoiceRepository.findByWorkOrderNo).toHaveBeenCalledWith(
      'WO-1',
      session,
    );
    expect(customerCreditRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        creditNo: 'CC-1',
        customerId: 'customer-id',
        sourceWorkOrderNo: 'WO-1',
        sourceInvoiceNo: 'INV-1',
        sourcePaymentNo: 'PAY-1',
        amount: 150,
      }),
      user,
      session,
    );
    expect(workOrderPaymentRepository.addCreditTransfer).toHaveBeenCalledWith(
      'payment-id',
      'WO-1',
      expect.objectContaining({ creditNo: 'CC-1', amount: 150 }),
      user,
      session,
    );
    expect(result.creditedAmount).toBe(150);
  });

  it('invoices repeated part lines across quotation revisions using their total issued quantity', async () => {
    const {
      service,
      invoiceRepository,
      workOrderService,
      quotationService,
      taskService,
      partIssueRepository,
    } = createService();
    workOrderService.getWorkOrderById.mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO-1',
      status: 'READY_DELIVERY',
      currentQuotationId: { toString: () => 'quotation-id' },
      vehicleId: {},
    });
    workOrderService.updateInvoice.mockResolvedValue({});
    invoiceRepository.create.mockImplementation(async (payload: any) => ({
      ...payload,
      _id: { toString: () => 'invoice-id' },
    }));
    quotationService.getQuotationById.mockResolvedValue({
      id: 'quotation-id',
      status: 'APPROVED',
      includeVat: false,
      discountAmount: 0,
      items: [
        {
          itemType: 'PART',
          productId: 'part-1',
          sku: 'BP-1',
          description: 'Brake pad',
          quantity: 1,
          unitPrice: 100,
          discountAmount: 0,
        },
        {
          itemType: 'PART',
          productId: 'part-1',
          sku: 'BP-1',
          description: 'Brake pad',
          quantity: 1,
          unitPrice: 100,
          discountAmount: 0,
        },
      ],
    });
    taskService.getTasksByWorkOrderNo.mockResolvedValue([
      { status: 'FINISHED' },
    ]);
    partIssueRepository.getPartIssueByWorkOrderNo.mockResolvedValue([
      {
        issueNo: 'PI-1',
        status: 'ISSUED',
        items: [
          {
            productId: 'part-1',
            sku: 'BP-1',
            // The invoice must show the quotation's wording (F-020).
            productName: 'Name typed at the counter',
            issuedQty: 2,
            unitPrice: 100,
            reason: 'NORMAL',
          },
        ],
      },
    ]);

    await service.createInvoice('work-order-id', {
      publicId: 'staff-1',
    } as any);

    expect(invoiceRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        grandTotal: 200,
        items: [
          expect.objectContaining({
            quantity: 1,
            totalAmount: 100,
            description: 'Brake pad',
          }),
          expect.objectContaining({
            quantity: 1,
            totalAmount: 100,
            description: 'Brake pad',
          }),
        ],
      }),
      expect.anything(),
      expect.anything(),
    );
  });

  it('prorates the header discount when fewer parts are billed than quoted (D9)', async () => {
    const {
      service,
      invoiceRepository,
      workOrderService,
      quotationService,
      taskService,
      partIssueRepository,
    } = createService();
    workOrderService.getWorkOrderById.mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO-1',
      status: 'READY_DELIVERY',
      currentQuotationId: { toString: () => 'quotation-id' },
      vehicleId: {},
    });
    workOrderService.updateInvoice.mockResolvedValue({});
    invoiceRepository.create.mockImplementation(async (payload: any) => ({
      ...payload,
      _id: { toString: () => 'invoice-id' },
    }));
    quotationService.getQuotationById.mockResolvedValue({
      id: 'quotation-id',
      status: 'APPROVED',
      includeVat: false,
      partTotal: 200,
      laborTotal: 0,
      serviceTotal: 0,
      discountAmount: 40,
      items: [
        {
          itemType: 'PART',
          productId: 'part-1',
          sku: 'BP-1',
          description: 'Brake pad',
          quantity: 2,
          unitPrice: 100,
          discountAmount: 0,
        },
      ],
    });
    taskService.getTasksByWorkOrderNo.mockResolvedValue([
      { status: 'FINISHED' },
    ]);
    partIssueRepository.getPartIssueByWorkOrderNo.mockResolvedValue([
      {
        issueNo: 'PI-1',
        status: 'ISSUED',
        items: [
          {
            productId: 'part-1',
            sku: 'BP-1',
            productName: 'Brake pad',
            issuedQty: 1,
            unitPrice: 100,
            reason: 'NORMAL',
          },
        ],
      },
    ]);

    await service.createInvoice('work-order-id', {
      publicId: 'staff-1',
    } as any);

    // Half of the quoted parts were billed, so half of the 40 discount.
    expect(invoiceRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ discountAmount: 20, grandTotal: 80 }),
      expect.anything(),
      expect.anything(),
    );
  });

  it('applies previous customer credit to the next invoice and records its allocation', async () => {
    const {
      service,
      invoiceRepository,
      workOrderService,
      workOrderPaymentRepository,
      customerCreditRepository,
      quotationService,
      taskService,
      partIssueRepository,
      documentNoService,
      session,
    } = createService();
    workOrderService.getWorkOrderById.mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO-2',
      status: 'READY_DELIVERY',
      currentQuotationId: { toString: () => 'quotation-id' },
      vehicleId: { customerId: 'customer-id' },
    });
    invoiceRepository.findByWorkOrderId.mockResolvedValue(null);
    invoiceRepository.create.mockImplementation(async (payload: any) => ({
      ...payload,
      _id: { toString: () => 'invoice-id' },
    }));
    quotationService.getQuotationById = jest.fn().mockResolvedValue({
      id: 'quotation-id',
      status: 'APPROVED',
      items: [
        {
          itemType: 'LABOR',
          description: 'Repair labor',
          quantity: 1,
          unitPrice: 100,
        },
      ],
      discountAmount: 0,
      includeVat: false,
    });
    taskService.getTasksByWorkOrderNo.mockResolvedValue([
      {
        status: 'FINISHED',
        estimateMinute: 60,
        actualMinute: 60,
      },
    ]);
    partIssueRepository.getPartIssueByWorkOrderNo.mockResolvedValue([]);
    customerCreditRepository.findAvailableByCustomerId.mockResolvedValue([
      {
        _id: { toString: () => 'credit-id' },
        creditNo: 'CC-1',
        amount: 150,
        usedAmount: 0,
      },
    ]);
    workOrderService.updateInvoice = jest.fn().mockResolvedValue({});
    documentNoService.generate.mockResolvedValue('INV-2');

    await service.createInvoice('work-order-id', {
      publicId: 'staff-1',
    } as any);

    expect(invoiceRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        grandTotal: 100,
        paidAmount: 100,
        customerCreditAppliedAmount: 100,
        appliedCustomerCredits: [{ creditNo: 'CC-1', amount: 100 }],
        status: 'PAID',
      }),
      expect.anything(),
      session,
    );
    expect(customerCreditRepository.allocateAmount).toHaveBeenCalledWith(
      'credit-id',
      { invoiceId: 'invoice-id', invoiceNo: 'INV-2', amount: 100 },
      expect.anything(),
      session,
    );
  });

  it('reopens a fully refunded invoice balance for collection', async () => {
    const { service, invoiceRepository, session, documentNoService } =
      createService();
    const user = { publicId: 'staff-1' };
    invoiceRepository.findById.mockResolvedValue({
      grandTotal: 1000,
      paidAmount: 1000,
      refundedAmount: 1000,
      status: 'REFUNDED',
    });
    invoiceRepository.addPayment.mockResolvedValue({ status: 'PAID' });
    documentNoService.generate.mockResolvedValue('PM-RECOLLECT');

    await service.receivePayment(
      'invoice-id',
      { amount: 1000, method: 'CASH' } as any,
      user as any,
    );

    expect(invoiceRepository.addPayment).toHaveBeenCalledWith(
      'invoice-id',
      expect.objectContaining({ paymentNo: 'PM-RECOLLECT', amount: 1000 }),
      2000,
      'PAID',
      user,
      session,
    );
  });

  it('calculates collection status from net paid amount after a partial refund', async () => {
    const { service, invoiceRepository, session } = createService();
    const user = { publicId: 'staff-1' };
    invoiceRepository.findById.mockResolvedValue({
      grandTotal: 1000,
      paidAmount: 1000,
      refundedAmount: 250,
      status: 'PARTIALLY_REFUNDED',
    });
    invoiceRepository.addPayment.mockResolvedValue({ status: 'PAID' });

    await service.receivePayment(
      'invoice-id',
      { amount: 250, method: 'CASH' } as any,
      user as any,
    );

    expect(invoiceRepository.addPayment).toHaveBeenCalledWith(
      'invoice-id',
      expect.objectContaining({ amount: 250 }),
      1250,
      'PAID',
      user,
      session,
    );
  });
});
