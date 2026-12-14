import { Types } from 'mongoose';
import { CustomerCrmRepository } from 'src/repository/customer-crm/customer-crm.repository';

describe('CustomerCrmRepository customer credit balance', () => {
  it('returns available customer credits with their remaining balances', async () => {
    const customerId = new Types.ObjectId();
    const vehicleId = new Types.ObjectId();
    const makeFindQuery = (value: unknown[]) => ({
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(value),
    });
    const customerRepository = {
      ensureLegacyBackfill: jest.fn().mockResolvedValue(undefined),
      findById: jest.fn().mockResolvedValue({
        _id: customerId,
        phoneNumber: '0812345678',
      }),
      findForVehicle: jest.fn().mockResolvedValue({
        data: [
          {
            id: customerId.toString(),
            vehicles: [{ id: vehicleId.toString() }],
          },
        ],
      }),
      toResponse: jest.fn().mockReturnValue({ id: customerId.toString() }),
    };
    const historyModel = { find: jest.fn().mockReturnValue(makeFindQuery([])) };
    const workOrderModel = {
      find: jest.fn().mockReturnValue(makeFindQuery([])),
    };
    const invoiceModel = { find: jest.fn() };
    const customerCreditModel = {
      find: jest.fn().mockReturnValue(
        makeFindQuery([
          {
            creditNo: 'CC-1',
            sourceWorkOrderNo: 'WO-1',
            sourceInvoiceNo: 'IV-1',
            amount: 150,
            usedAmount: 50,
          },
          {
            creditNo: 'CC-2',
            sourceWorkOrderNo: 'WO-2',
            sourceInvoiceNo: 'IV-2',
            amount: 25,
            usedAmount: 25,
          },
        ]),
      ),
    };
    const repository = new CustomerCrmRepository(
      customerRepository as any,
      historyModel as any,
      workOrderModel as any,
      invoiceModel as any,
      customerCreditModel as any,
    );

    const detail = await repository.findCustomerDetail(customerId.toString());

    expect(customerCreditModel.find).toHaveBeenCalledWith({
      customerId,
      isDeleted: false,
    });
    expect(detail?.customerCredits).toEqual({
      availableAmount: 100,
      credits: [
        {
          creditNo: 'CC-1',
          sourceWorkOrderNo: 'WO-1',
          sourceInvoiceNo: 'IV-1',
          amount: 150,
          usedAmount: 50,
          availableAmount: 100,
        },
      ],
    });
  });
});
