import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { CustomerRepository } from 'src/repository/customer/customer.repository';
import { ServiceHistoryEntity } from 'src/repository/service-history/service-history.schema';
import { WorkOrderEntity } from 'src/repository/work-order/work-order.schema';
import { InvoiceEntity } from 'src/repository/invoice/invoice.schema';
import { CustomerCreditEntity } from 'src/repository/customer-credit/customer-credit.schema';

type CustomerListQuery = {
  page: number;
  limit: number;
  search?: string;
  allowPhoneSearch?: boolean;
};

/** CRM reads the canonical customer profile; vehicles retain a synced snapshot only. */
@Injectable()
export class CustomerCrmRepository {
  constructor(
    private readonly customerRepository: CustomerRepository,
    @InjectModel(ServiceHistoryEntity.name, 'autoservice')
    private readonly historyModel: Model<ServiceHistoryEntity>,
    @InjectModel(WorkOrderEntity.name, 'autoservice')
    private readonly workOrderModel: Model<WorkOrderEntity>,
    @InjectModel(InvoiceEntity.name, 'autoservice')
    private readonly invoiceModel: Model<InvoiceEntity>,
    @InjectModel(CustomerCreditEntity.name, 'autoservice')
    private readonly customerCreditModel: Model<CustomerCreditEntity>,
  ) {}

  findCustomers(query: CustomerListQuery) {
    return this.customerRepository.findForVehicle(query);
  }

  async findCustomerDetail(customerId: string) {
    await this.customerRepository.ensureLegacyBackfill();
    const customer = await this.customerRepository.findById(customerId);
    if (!customer) return null;

    const vehiclesResult = await this.customerRepository.findForVehicle({
      page: 1,
      limit: 1,
      search: customer.phoneNumber,
    });
    const vehicles =
      vehiclesResult.data.find((item: any) => item.id === customerId)
        ?.vehicles ?? [];
    const vehicleIds = vehicles.map(
      (vehicle: any) => new Types.ObjectId(vehicle.id),
    );
    const [histories, workOrders, customerCreditRecords] = await Promise.all([
      this.historyModel
        .find({ vehicleId: { $in: vehicleIds }, isDeleted: false })
        .sort({ createdAt: -1 })
        .lean(),
      this.workOrderModel
        .find({ vehicleId: { $in: vehicleIds }, isDeleted: false })
        .sort({ checkInDate: -1 })
        .lean(),
      this.customerCreditModel
        .find({ customerId: new Types.ObjectId(customerId), isDeleted: false })
        .sort({ createdAt: -1 })
        .lean(),
    ]);
    const availableCustomerCredits = customerCreditRecords
      .map((credit) => {
        const amount = Number(credit.amount ?? 0);
        const usedAmount = Number(credit.usedAmount ?? 0);
        return {
          creditNo: credit.creditNo,
          sourceWorkOrderNo: credit.sourceWorkOrderNo,
          sourceInvoiceNo: credit.sourceInvoiceNo,
          amount,
          usedAmount,
          availableAmount: Math.max(0, amount - usedAmount),
        };
      })
      .filter((credit) => credit.availableAmount > 0.005);
    const workOrderIds = workOrders.map(
      (workOrder) => workOrder._id as Types.ObjectId,
    );
    const invoices = workOrderIds.length
      ? await this.invoiceModel
          .find({ workOrderId: { $in: workOrderIds }, isDeleted: false })
          .sort({ createdAt: -1 })
          .lean()
      : [];
    const invoiceByWorkOrder = new Map(
      invoices.map((invoice) => [String(invoice.workOrderId), invoice]),
    );
    const totalSpent = invoices.reduce(
      (sum, invoice) => sum + (invoice.paidAmount ?? 0),
      0,
    );
    const lastVisitDate =
      (histories[0] as { createdAt?: Date } | undefined)?.createdAt ??
      workOrders[0]?.checkInDate;

    return {
      customer: this.customerRepository.toResponse(customer),
      kpis: {
        vehicleCount: vehicles.length,
        totalVisits: histories.length,
        totalSpent,
        openWorkOrders: workOrders.filter(
          (workOrder) =>
            !['COMPLETED', 'CANCELLED'].includes(String(workOrder.status)),
        ).length,
        lastVisitDate,
      },
      customerCredits: {
        availableAmount: Number(
          availableCustomerCredits
            .reduce((sum, credit) => sum + credit.availableAmount, 0)
            .toFixed(2),
        ),
        credits: availableCustomerCredits,
      },
      vehicles,
      serviceHistory: histories,
      workOrders: workOrders.map((workOrder) => ({
        ...workOrder,
        invoice: invoiceByWorkOrder.get(String(workOrder._id)) ?? null,
      })),
    };
  }
}
