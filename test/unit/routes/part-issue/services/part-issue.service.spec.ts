jest.mock('src/repository/part-issue/part-issue.repository', () => ({
  PartIssueRepository: class PartIssueRepository {},
}));
jest.mock('src/repository/quotation/quotation.repository', () => ({
  QuotationRepository: class QuotationRepository {},
}));
jest.mock(
  'src/routes/stock-management/services/stock-management.service',
  () => ({
    StockManagementService: class StockManagementService {},
  }),
);
jest.mock('src/routes/work-order/services/work-order.service', () => ({
  WorkOrderService: class WorkOrderService {},
}));
jest.mock('src/routes/task/services/task.service', () => ({
  TaskService: class TaskService {},
}));
jest.mock('src/common/services/document-no.service', () => ({
  DocumentNoService: class DocumentNoService {},
}));

import {
  EPartIssueReason,
  EPartIssueStatus,
} from 'src/routes/part-issue/enums/part-issue.enum';
import {
  EQuotationItemType,
  EQuotationStatus,
} from 'src/routes/quotation/enums/quotation.enum';
import { PartIssueService } from 'src/routes/part-issue/services/part-issue.service';
import type { AuthUser } from 'src/types/user.type';
import type { CreatePartIssueDto } from 'src/routes/part-issue/dtos/part-issue.dto';

/** A connection whose transactions simply run the callback once. */

/** Products mock: every id resolves to a catalogue entry derived from it. */
function catalogue(known?: string[]) {
  return {
    getProductSnapshotsByIds: jest.fn((ids: string[]) =>
      Promise.resolve(
        new Map(
          ids
            .filter((id) => !known || known.includes(id))
            .map((id) => [id, { sku: `SKU-${id}`, name: `Catalogue ${id}` }]),
        ),
      ),
    ),
  };
}

function transactionalConnection(session: Record<string, unknown> = {}) {
  return {
    startSession: jest.fn().mockResolvedValue({
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
      ...session,
    }),
  };
}

describe('PartIssueService quotation availability', () => {
  it('keeps consumed quantities from cancelled issues and excludes complimentary additions', async () => {
    const quotationRepository = {
      getQuotationById: jest.fn().mockResolvedValue({
        quotationNo: 'QT-1',
        status: EQuotationStatus.APPROVED,
        workOrderId: { workOrderNo: 'WO2026000001' },
        items: [
          {
            itemType: EQuotationItemType.PART,
            productId: 'part-1',
            sku: 'BP-1',
            description: 'Brake pad',
            quantity: 5,
            unitPrice: 100,
          },
        ],
      }),
    };
    const partIssueRepository = {
      getPartIssueByWorkOrderNo: jest.fn().mockResolvedValue([
        {
          status: EPartIssueStatus.CANCELLED,
          items: [
            {
              productId: 'part-1',
              requestedQty: 3,
              reservedQty: 0,
              issuedQty: 1,
              reason: EPartIssueReason.NORMAL,
              isAdditionalCharge: false,
            },
            {
              productId: 'part-1',
              requestedQty: 1,
              reservedQty: 0,
              issuedQty: 1,
              reason: EPartIssueReason.ADDITIONAL,
              isAdditionalCharge: false,
            },
          ],
        },
        {
          status: EPartIssueStatus.REQUESTED,
          items: [
            {
              productId: 'part-1',
              requestedQty: 2,
              reservedQty: 0,
              issuedQty: 0,
              reason: EPartIssueReason.NORMAL,
              isAdditionalCharge: false,
            },
          ],
        },
      ]),
    };
    const service = new PartIssueService(
      {} as any,
      partIssueRepository as any,
      quotationRepository as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      catalogue() as never,
    );

    const result = await service.getQuotationPartAvailability('quotation-1');

    expect(result.items[0]).toEqual(
      expect.objectContaining({
        requestedQty: 3,
        issuedQty: 1,
        availableQty: 2,
      }),
    );
    expect(partIssueRepository.getPartIssueByWorkOrderNo).toHaveBeenCalledWith(
      'WO2026000001',
      undefined,
    );
  });

  it('counts previous revision issues and combines repeated quoted product lines', async () => {
    const quotationRepository = {
      getQuotationById: jest.fn().mockResolvedValue({
        quotationNo: 'QT-2',
        status: EQuotationStatus.APPROVED,
        workOrderId: { workOrderNo: 'WO2026000001' },
        items: [
          {
            itemType: EQuotationItemType.PART,
            productId: 'part-1',
            sku: 'BP-1',
            description: 'Brake pad',
            quantity: 1,
            unitPrice: 100,
          },
          {
            itemType: EQuotationItemType.PART,
            productId: 'part-1',
            sku: 'BP-1',
            description: 'Brake pad',
            quantity: 2,
            unitPrice: 100,
          },
        ],
      }),
    };
    const partIssueRepository = {
      getPartIssueByWorkOrderNo: jest.fn().mockResolvedValue([
        {
          quotationId: 'old-quotation-id',
          status: EPartIssueStatus.ISSUED,
          items: [
            {
              productId: 'part-1',
              requestedQty: 1,
              reservedQty: 0,
              issuedQty: 1,
              reason: EPartIssueReason.NORMAL,
              isAdditionalCharge: false,
            },
          ],
        },
      ]),
    };
    const service = new PartIssueService(
      {} as any,
      partIssueRepository as any,
      quotationRepository as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      catalogue() as never,
    );

    const result =
      await service.getQuotationPartAvailability('new-quotation-id');

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        quotationQty: 3,
        requestedQty: 1,
        issuedQty: 1,
        availableQty: 2,
      }),
    );
  });

  it('continues a reserved request from the previous approved quotation after revision', async () => {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const issue = {
      issueNo: 'PI-1',
      workOrderNo: 'WO2026000001',
      quotationId: 'old-quotation-id',
      status: EPartIssueStatus.REQUESTED,
      items: [
        {
          productId: 'part-1',
          sku: 'BP-1',
          productName: 'Brake pad',
          requestedQty: 1,
          reservedQty: 0,
          issuedQty: 0,
          reason: EPartIssueReason.NORMAL,
          isAdditionalCharge: false,
          unitPrice: 100,
        },
      ],
    };
    const partIssueRepository = {
      getPartIssueByIssueNo: jest.fn().mockResolvedValue(issue),
      getPartIssueByWorkOrderNo: jest.fn().mockResolvedValue([issue]),
      updateItems: jest
        .fn()
        .mockResolvedValue({ status: EPartIssueStatus.RESERVED }),
    };
    const quotationRepository = {
      getQuotationById: jest.fn().mockResolvedValue({
        quotationNo: 'QT-2',
        status: EQuotationStatus.APPROVED,
        workOrderId: { workOrderNo: 'WO2026000001' },
        items: [
          {
            itemType: EQuotationItemType.PART,
            productId: 'part-1',
            sku: 'BP-1',
            description: 'Brake pad',
            quantity: 2,
            unitPrice: 100,
          },
        ],
      }),
    };
    const stockManagementService = {
      reserveStock: jest.fn().mockResolvedValue({}),
    };
    const service = new PartIssueService(
      { startSession: jest.fn().mockResolvedValue(session) } as any,
      partIssueRepository as any,
      quotationRepository as any,
      stockManagementService as any,
      {
        getWorkOrderByNo: jest.fn().mockResolvedValue({
          status: 'IN_PROGRESS',
          currentQuotationId: 'new-quotation-id',
        }),
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      catalogue() as never,
    );

    await service.reserve('PI-1', { publicId: 'staff-1' } as any);

    expect(stockManagementService.reserveStock).toHaveBeenCalledWith(
      'part-1',
      expect.objectContaining({ quantity: 1 }),
      expect.anything(),
      session,
    );
    expect(partIssueRepository.updateItems).toHaveBeenCalledWith(
      'PI-1',
      expect.objectContaining({ status: EPartIssueStatus.RESERVED }),
      session,
    );
  });
});

describe('PartIssueService billing-exempt warranty requests', () => {
  it('creates no-quote warranty part issues at zero customer price', async () => {
    const partIssueRepository = {
      createPartIssue: jest.fn().mockResolvedValue({ issueNo: 'PI-1' }),
    };
    const service = new PartIssueService(
      transactionalConnection() as any,
      partIssueRepository as any,
      {} as any,
      {} as any,
      {
        lockForPartIssue: jest.fn().mockResolvedValue(undefined),
        getWorkOrderByNo: jest.fn().mockResolvedValue({
          _id: { toString: () => 'work-order-id' },
          workOrderNo: 'WO2026000001',
          status: 'IN_PROGRESS',
          billingExempt: true,
        }),
      } as any,
      {
        getTaskForUser: jest.fn().mockResolvedValue({
          taskNo: 'WO2026000001-T001',
          workOrderNo: 'WO2026000001',
        }),
      } as any,
      { generate: jest.fn().mockResolvedValue('PI-1') } as any,
      {} as any,
      {} as any,
      catalogue() as never,
    );

    await service.createIssue(
      {
        workOrderNo: 'WO2026000001',
        taskNo: 'WO2026000001-T001',
        items: [
          {
            productId: '507f1f77bcf86cd799439011',
            sku: 'BP-1',
            productName: 'Brake pad',
            requestedQty: 1,
            reason: EPartIssueReason.NORMAL,
            isAdditionalCharge: false,
            unitPrice: 2500,
          },
        ],
      } as any,
      { publicId: 'staff-1' } as any,
    );

    const createPayload = partIssueRepository.createPartIssue.mock.calls[0][0];
    expect(createPayload).not.toHaveProperty('quotationId');
    expect(createPayload).not.toHaveProperty('quotationNo');
    expect(createPayload.items[0].unitPrice).toBe(0);
  });

  it('rejects customer-charged parts for billing-exempt warranty work', async () => {
    const partIssueRepository = { createPartIssue: jest.fn() };
    const service = new PartIssueService(
      transactionalConnection() as any,
      partIssueRepository as any,
      {} as any,
      {} as any,
      {
        lockForPartIssue: jest.fn().mockResolvedValue(undefined),
        getWorkOrderByNo: jest.fn().mockResolvedValue({
          _id: { toString: () => 'work-order-id' },
          workOrderNo: 'WO2026000001',
          status: 'IN_PROGRESS',
          billingExempt: true,
        }),
      } as any,
      {
        getTaskForUser: jest.fn().mockResolvedValue({
          taskNo: 'WO2026000001-T001',
          workOrderNo: 'WO2026000001',
        }),
      } as any,
      {} as any,
      {} as any,
      {} as any,
      catalogue() as never,
    );

    await expect(
      service.createIssue(
        {
          workOrderNo: 'WO2026000001',
          taskNo: 'WO2026000001-T001',
          items: [
            {
              productId: '507f1f77bcf86cd799439011',
              sku: 'BP-1',
              productName: 'Brake pad',
              requestedQty: 1,
              reason: EPartIssueReason.ADDITIONAL,
              isAdditionalCharge: true,
              unitPrice: 2500,
            },
          ],
        } as any,
        { publicId: 'staff-1' } as any,
      ),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(partIssueRepository.createPartIssue).not.toHaveBeenCalled();
  });
});

describe('PartIssueService returns', () => {
  const buildService = (invoice: unknown) => {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const partIssueRepository = {
      getPartIssueByIssueNo: jest.fn().mockResolvedValue({
        issueNo: 'PI-1',
        workOrderNo: 'WO2026000001',
        taskNo: 'WO2026000001-T001',
        status: EPartIssueStatus.ISSUED,
        items: [
          {
            productId: 'part-1',
            sku: 'BP-1',
            productName: 'Brake pad',
            requestedQty: 2,
            reservedQty: 0,
            issuedQty: 2,
            returnedQty: 0,
            reason: EPartIssueReason.NORMAL,
            isAdditionalCharge: false,
            unitPrice: 100,
          },
        ],
      }),
      updateItems: jest.fn().mockResolvedValue({ issueNo: 'PI-1' }),
    };
    const stockManagementService = {
      returnPartIssueStock: jest.fn().mockResolvedValue({}),
    };
    const invoiceRepository = {
      findByWorkOrderNo: jest.fn().mockResolvedValue(invoice),
    };
    const service = new PartIssueService(
      { startSession: jest.fn().mockResolvedValue(session) } as any,
      partIssueRepository as any,
      {} as any,
      stockManagementService as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      invoiceRepository as any,
      catalogue() as never,
    );
    return { service, stockManagementService, partIssueRepository };
  };
  const payload = { items: [{ productId: 'part-1', returnedQty: 1 }] } as any;
  const stockController = { publicId: 'stc-1', role: 'STC' } as any;

  it('rejects a return once the work order has an invoice', async () => {
    const { service, stockManagementService } = buildService({
      invoiceNo: 'INV-1',
    });

    await expect(
      service.returnIssuedParts('PI-1', payload, stockController),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(stockManagementService.returnPartIssueStock).not.toHaveBeenCalled();
  });

  it('returns stock and records the returned quantity before invoicing', async () => {
    const { service, stockManagementService, partIssueRepository } =
      buildService(null);

    await service.returnIssuedParts('PI-1', payload, stockController);

    expect(stockManagementService.returnPartIssueStock).toHaveBeenCalledTimes(
      1,
    );
    expect(
      partIssueRepository.updateItems.mock.calls[0][1].items[0].returnedQty,
    ).toBe(1);
  });
});

describe('PartIssueService mechanic scope (F-062)', () => {
  const build = (getTaskForUser: jest.Mock) => {
    const partIssueRepository = { createPartIssue: jest.fn() };
    const workOrderService = {
      lockForPartIssue: jest.fn().mockResolvedValue(undefined),
      getWorkOrderByNo: jest
        .fn()
        .mockResolvedValue({ status: 'IN_PROGRESS', billingExempt: true }),
    };
    const service = new PartIssueService(
      transactionalConnection() as any,
      partIssueRepository as any,
      {} as any,
      {} as any,
      workOrderService as any,
      { getTaskForUser } as any,
      {} as any,
      {} as any,
      {} as any,
      catalogue() as never,
    );
    return { service, partIssueRepository };
  };
  const payload = {
    workOrderNo: 'WO2026000001',
    taskNo: 'WO2026000001-T001',
    items: [],
  } as any;
  const mechanic = { role: 'MEC', publicId: 'mec-1' } as any;

  it('checks the task through the user-scoped lookup', async () => {
    const getTaskForUser = jest.fn().mockRejectedValue({ resultCode: '4030' });
    const { service, partIssueRepository } = build(getTaskForUser);

    await expect(service.createIssue(payload, mechanic)).rejects.toEqual({
      resultCode: '4030',
    });
    expect(getTaskForUser).toHaveBeenCalledWith('WO2026000001-T001', mechanic);
    expect(partIssueRepository.createPartIssue).not.toHaveBeenCalled();
  });
});

describe('PartIssueService transactional create (F-021)', () => {
  const quotation = {
    quotationNo: 'QT-1',
    status: EQuotationStatus.APPROVED,
    workOrderId: { _id: 'work-order-id', workOrderNo: 'WO2026000001' },
    items: [
      {
        itemType: EQuotationItemType.PART,
        productId: 'part-1',
        sku: 'BP-1',
        description: 'Brake pad',
        quantity: 2,
        unitPrice: 100,
      },
    ],
  };
  const payload = {
    workOrderNo: 'WO2026000001',
    quotationId: 'quotation-1',
    items: [
      {
        productId: 'part-1',
        sku: 'BP-1',
        productName: 'Brake pad',
        requestedQty: 2,
        reason: EPartIssueReason.NORMAL,
        isAdditionalCharge: false,
        unitPrice: 100,
      },
    ],
  } as CreatePartIssueDto;
  const user = { role: 'STC', publicId: 'stc-1' } as AuthUser;

  const build = (existingIssues: unknown[], products = catalogue()) => {
    const session = { id: 'session-1' };
    const connection = transactionalConnection(session);
    const calls: string[] = [];
    const workOrderService = {
      getWorkOrderByNo: jest.fn().mockResolvedValue({
        _id: 'work-order-id',
        status: 'IN_PROGRESS',
        currentQuotationId: 'quotation-1',
      }),
      lockForPartIssue: jest.fn(() => {
        calls.push('lock');
        return Promise.resolve();
      }),
    };
    const partIssueRepository = {
      getPartIssueByWorkOrderNo: jest.fn(() => {
        calls.push('read issues');
        return Promise.resolve(existingIssues);
      }),
      createPartIssue: jest.fn().mockResolvedValue({ issueNo: 'PI-2' }),
    };
    const quotationRepository = {
      getQuotationById: jest.fn().mockResolvedValue(quotation),
    };
    const service = new PartIssueService(
      connection as any,
      partIssueRepository as any,
      quotationRepository as any,
      {} as any,
      workOrderService as any,
      {} as any,
      { generate: jest.fn().mockResolvedValue('PI-2') } as any,
      {} as any,
      {} as any,
      products as never,
    );
    return { service, workOrderService, partIssueRepository, calls };
  };

  it('locks the work order before checking quantities, and writes in the same session', async () => {
    const { service, workOrderService, partIssueRepository, calls } = build([]);

    await service.createIssue(payload, user);

    const session: unknown = expect.objectContaining({ id: 'session-1' });
    expect(workOrderService.getWorkOrderByNo).toHaveBeenCalledWith(
      'WO2026000001',
      session,
    );
    expect(workOrderService.lockForPartIssue).toHaveBeenCalledWith(
      'work-order-id',
      session,
    );
    expect(calls).toEqual(['lock', 'read issues']);
    expect(partIssueRepository.getPartIssueByWorkOrderNo).toHaveBeenCalledWith(
      'WO2026000001',
      session,
    );
    expect(partIssueRepository.createPartIssue).toHaveBeenCalledWith(
      expect.objectContaining({ issueNo: 'PI-2' }),
      user,
      session,
    );
  });

  it('refuses a request the committed issues no longer leave room for', async () => {
    // What the retried transaction sees after a concurrent request committed.
    const { service, partIssueRepository } = build([
      {
        status: EPartIssueStatus.REQUESTED,
        items: [
          {
            productId: 'part-1',
            requestedQty: 2,
            reservedQty: 0,
            issuedQty: 0,
            reason: EPartIssueReason.NORMAL,
            isAdditionalCharge: false,
          },
        ],
      },
    ]);

    await expect(service.createIssue(payload, user)).rejects.toMatchObject({
      resultCode: '4009',
    });
    expect(partIssueRepository.createPartIssue).not.toHaveBeenCalled();
  });
  it('snapshots sku and name from the catalogue and price from the quotation (F-020)', async () => {
    const { service, partIssueRepository } = build([]);
    const tampered = {
      ...payload,
      items: [
        {
          ...payload.items[0],
          sku: 'FAKE-1',
          productName: 'Something else',
          unitPrice: 1,
        },
      ],
    } as CreatePartIssueDto;

    await service.createIssue(tampered, user);

    const [created] = partIssueRepository.createPartIssue.mock.calls[0] as [
      { items: Array<Record<string, unknown>> },
    ];
    expect(created.items[0]).toMatchObject({
      sku: 'SKU-part-1',
      productName: 'Catalogue part-1',
      unitPrice: 100,
    });
  });

  it('rejects a product that is not in the catalogue', async () => {
    const { service, partIssueRepository } = build([], catalogue([]));

    await expect(service.createIssue(payload, user)).rejects.toMatchObject({
      resultCode: '4040',
    });
    expect(partIssueRepository.createPartIssue).not.toHaveBeenCalled();
  });
});
