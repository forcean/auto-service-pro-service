import { Inject, Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession, Connection } from 'mongoose';
import { BusinessException } from 'src/common/exceptions/business.exception';
import {
  roundMoney,
  sumMoney,
  toMinorUnits,
} from 'src/common/utils/money.util';
import { DocumentNoService } from 'src/common/services/document-no.service';
import { EDocumentType } from 'src/common/enums/document-type.enum';
import { InvoiceRepository } from 'src/repository/invoice/invoice.repository';
import { WorkOrderRepository } from 'src/repository/work-order/work-order.repository';
import { PartIssueRepository } from 'src/repository/part-issue/part-issue.repository';
import { ServiceHistoryRepository } from 'src/repository/service-history/service-history.repository';
import { WorkOrderPaymentRepository } from 'src/repository/work-order-payment/work-order-payment.repository';
import { CustomerCreditRepository } from 'src/repository/customer-credit/customer-credit.repository';
import { CustomerRepository } from 'src/repository/customer/customer.repository';
import { UsersRepository } from 'src/repository/users/users.repository';
import { InvoiceAuditEvent } from 'src/repository/invoice/invoice.schema';
import { AuthUser } from 'src/types/user.type';
import { QuotationService } from '../../quotation/services/quotation.service';
import { WorkOrderService } from '../../work-order/services/work-order.service';
import { TaskService } from '../../task/services/task.service';
import { ETaskStatus } from '../../task/enums/task.enum';
import {
  EQuotationItemType,
  EQuotationStatus,
} from '../../quotation/enums/quotation.enum';
import {
  EInvoiceItemType,
  EInvoiceStatus,
  EPaymentMethod,
  EWorkOrderPaymentType,
} from '../enums/billing.enum';
import {
  CreatePaymentDto,
  CreateCustomerCreditTransferDto,
  CreateRefundDto,
  CreateWorkOrderPaymentDto,
  InvoiceListQueryDto,
  PaymentListQueryDto,
  VoidInvoiceDto,
} from '../dtos/billing.dto';
import {
  aggregateBillableIssuedParts,
  allocateCustomerCredits,
  calculateLaborFactor,
  calculateLineAmount,
  hasUnresolvedPartIssues,
  prorateHeaderDiscount,
} from '../utils/billing.utils';
import { getActiveRequiredExecutionTasks } from '../../work-order/utils/work-order-progress.util';
import { getPagination } from 'src/common/utils/pagination.util';
import { SortCriterial } from 'src/common/pipes/parse-sort.pipe';
import { AccountingService } from '../../accounting/services/accounting.service';
import { JournalLine } from 'src/repository/accounting/accounting.schema';

type ReceiptPrintSize = 'a4' | '80mm' | '58mm';

/** The invoice fields that void and refund checks rely on. */
/** An invoice audit event with the actor's name for display. */
export interface IInvoiceAuditEventView extends InvoiceAuditEvent {
  performedByName?: string;
}

export interface IBillingInvoice {
  _id: { toString(): string };
  invoiceNo: string;
  status?: string;
  createdAt?: Date;
  paidAmount?: number;
  grandTotal?: number;
  refundedAmount?: number;
  payments?: Array<{ amount?: number }>;
  appliedPrepayments?: Array<{ paymentNo: string; amount: number }>;
  appliedCustomerCredits?: Array<{ creditNo: string; amount: number }>;
}

/** The prepayment fields that refund checks rely on. */
export interface IBillingPrepayment {
  _id: { toString(): string };
  method: EPaymentMethod;
  amount?: number;
  allocatedAmount?: number;
  refundedAmount?: number;
  creditedAmount?: number;
}

@Injectable()
export class BillingService {
  constructor(
    @InjectConnection('autoservice') private readonly connection: Connection,
    @Inject(InvoiceRepository)
    private readonly invoiceRepository: InvoiceRepository,
    @Inject(WorkOrderRepository)
    private readonly workOrderRepository: WorkOrderRepository,
    @Inject(PartIssueRepository)
    private readonly partIssueRepository: PartIssueRepository,
    @Inject(ServiceHistoryRepository)
    private readonly serviceHistoryRepository: ServiceHistoryRepository,
    @Inject(WorkOrderPaymentRepository)
    private readonly workOrderPaymentRepository: WorkOrderPaymentRepository,
    @Inject(QuotationService)
    private readonly quotationService: QuotationService,
    @Inject(WorkOrderService)
    private readonly workOrderService: WorkOrderService,
    @Inject(TaskService) private readonly taskService: TaskService,
    @Inject(DocumentNoService)
    private readonly documentNoService: DocumentNoService,
    @Inject(CustomerCreditRepository)
    private readonly customerCreditRepository: CustomerCreditRepository,
    @Inject(CustomerRepository)
    private readonly customerRepository: CustomerRepository,
    @Inject(AccountingService)
    private readonly accountingService: AccountingService,
    @Inject(UsersRepository)
    private readonly usersRepository: UsersRepository,
  ) {}

  async createInvoice(workOrderId: string, user: AuthUser) {
    const session = await this.connection.startSession();
    try {
      let result: any;
      await session.withTransaction(async () => {
        const workOrder: any =
          await this.workOrderService.getWorkOrderById(workOrderId);
        if (workOrder.billingExempt === true) {
          throw new BusinessException(
            '4001',
            'Warranty work orders are exempt from customer invoicing',
          );
        }
        if (
          workOrder.status !== 'COMPLETED' &&
          workOrder.status !== 'READY_DELIVERY'
        ) {
          throw new BusinessException(
            '4001',
            'Work order must pass QC before invoicing',
          );
        }
        const tasks: any[] = await this.taskService.getTasksByWorkOrderNo(
          workOrder.workOrderNo,
        );
        const billingTasks = getActiveRequiredExecutionTasks(tasks);
        if (
          !billingTasks.length ||
          billingTasks.some((task) => task.status !== ETaskStatus.FINISHED)
        ) {
          throw new BusinessException(
            '4001',
            'All required active work order tasks must be finished before invoicing',
          );
        }
        const laborFactor = calculateLaborFactor(billingTasks);
        if (await this.findInvoiceForWorkOrder(workOrder, session)) {
          throw new BusinessException(
            '4090',
            'Invoice already exists for this work order',
          );
        }
        if (!workOrder.currentQuotationId) {
          throw new BusinessException('4001', 'Approved quotation is required');
        }
        const quotation: any = await this.quotationService.getQuotationById(
          workOrder.currentQuotationId.toString(),
        );
        if (quotation.status !== EQuotationStatus.APPROVED) {
          throw new BusinessException(
            '4001',
            'Quotation must be approved before invoicing',
          );
        }

        const issues: any[] =
          await this.partIssueRepository.getPartIssueByWorkOrderNo(
            workOrder.workOrderNo,
            session,
          );
        if (hasUnresolvedPartIssues(issues)) {
          throw new BusinessException(
            '4001',
            'All part issue requests must be issued or cancelled before invoicing',
          );
        }
        const issuedParts = aggregateBillableIssuedParts(issues);
        const remainingIssuedQuantity = new Map(
          Array.from(issuedParts, ([productId, part]) => [
            productId,
            part.quantity,
          ]),
        );

        const items: any[] = [];
        for (const quoteItem of quotation.items ?? []) {
          if (quoteItem.itemType === EQuotationItemType.PART) {
            const productId = quoteItem.productId?.toString() ?? '';
            const actual = issuedParts.get(productId);
            if (!actual) {
              throw new BusinessException(
                '4001',
                `Part has not been issued for ${quoteItem.sku}`,
              );
            }
            const quantity = Math.min(
              Number(quoteItem.quantity),
              remainingIssuedQuantity.get(productId) ?? 0,
            );
            if (quantity <= 0) continue;
            const lineDiscount =
              Number(quoteItem.discountAmount ?? 0) *
              (quantity / quoteItem.quantity);
            items.push({
              itemType: EInvoiceItemType.PART,
              productId: quoteItem.productId,
              sku: quoteItem.sku,
              // The approved quotation is what the customer agreed to (F-020).
              description: quoteItem.description || actual.description,
              quantity,
              unitPrice: quoteItem.unitPrice,
              discountAmount: lineDiscount,
              totalAmount: calculateLineAmount(
                quantity,
                quoteItem.unitPrice,
                lineDiscount,
              ),
              sourcePartIssueNo: actual.issueNo,
              sourcePartIssueNos: actual.issueNos,
            });
            remainingIssuedQuantity.set(
              productId,
              (remainingIssuedQuantity.get(productId) ?? 0) - quantity,
            );
          } else {
            const quantity =
              quoteItem.itemType === EQuotationItemType.LABOR
                ? Number((quoteItem.quantity * laborFactor).toFixed(2))
                : quoteItem.quantity;
            const discount =
              Number(quoteItem.discountAmount ?? 0) *
              (quantity / quoteItem.quantity);
            const invoiceQuantity = Math.max(quantity, 0.01);
            items.push({
              itemType: quoteItem.itemType,
              description: quoteItem.description,
              quantity: invoiceQuantity,
              unitPrice: quoteItem.unitPrice,
              discountAmount: discount,
              totalAmount: calculateLineAmount(
                invoiceQuantity,
                quoteItem.unitPrice,
                discount,
              ),
            });
          }
        }
        if (
          Array.from(remainingIssuedQuantity.values()).some(
            (quantity) => quantity > 0.005,
          )
        )
          throw new BusinessException(
            '4001',
            'Issued parts do not match the approved quotation',
          );

        const partTotal = sumMoney(
          items
            .filter((i) => i.itemType === EInvoiceItemType.PART)
            .map((i) => i.totalAmount),
        );
        const laborTotal = sumMoney(
          items
            .filter((i) => i.itemType === EInvoiceItemType.LABOR)
            .map((i) => i.totalAmount),
        );
        const serviceTotal = sumMoney(
          items
            .filter((i) => i.itemType === EInvoiceItemType.SERVICE)
            .map((i) => i.totalAmount),
        );
        const subtotal = sumMoney([partTotal, laborTotal, serviceTotal]);
        const discountAmount = prorateHeaderDiscount(
          Number(quotation.discountAmount ?? 0),
          subtotal,
          sumMoney([
            Number(quotation.partTotal ?? 0),
            Number(quotation.laborTotal ?? 0),
            Number(quotation.serviceTotal ?? 0),
          ]),
        );
        const beforeVat = this.money(subtotal - discountAmount);
        const vatAmount = quotation.includeVat
          ? this.money((beforeVat * Number(quotation.taxPercent ?? 7)) / 100)
          : 0;
        const grandTotal = sumMoney([beforeVat, vatAmount]);
        const vehicle: any = workOrder.vehicleId;
        const availablePrepayments =
          await this.workOrderPaymentRepository.findAvailableByWorkOrderNo(
            workOrder.workOrderNo,
            session,
          );
        let remainingToApply = grandTotal;
        const appliedPrepayments = availablePrepayments
          .map((payment: any) => {
            const available =
              Number(payment.amount) -
              Number(payment.allocatedAmount ?? 0) -
              Number(payment.refundedAmount ?? 0) -
              Number(payment.creditedAmount ?? 0);
            const amount = Math.min(Math.max(available, 0), remainingToApply);
            remainingToApply -= amount;
            return amount > 0
              ? {
                  paymentId: payment._id.toString(),
                  paymentNo: payment.paymentNo,
                  type: payment.type,
                  amount,
                }
              : null;
          })
          .filter(Boolean) as Array<{
          paymentId: string;
          paymentNo: string;
          type: EWorkOrderPaymentType;
          amount: number;
        }>;
        const prepaymentAppliedAmount = Number(
          appliedPrepayments
            .reduce((sum, item) => sum + item.amount, 0)
            .toFixed(2),
        );
        const customerId = vehicle?.customerId
          ? String(vehicle.customerId)
          : undefined;
        const availableCustomerCredits = customerId
          ? await this.customerCreditRepository.findAvailableByCustomerId(
              customerId,
              session,
            )
          : [];
        const customerCreditAllocation = allocateCustomerCredits(
          availableCustomerCredits as any[],
          remainingToApply,
        );
        const customerCreditAppliedAmount =
          customerCreditAllocation.appliedAmount;
        const totalAppliedAmount = Number(
          (prepaymentAppliedAmount + customerCreditAppliedAmount).toFixed(2),
        );
        const initialStatus =
          totalAppliedAmount >= grandTotal
            ? EInvoiceStatus.PAID
            : totalAppliedAmount > 0
              ? EInvoiceStatus.PARTIALLY_PAID
              : EInvoiceStatus.ISSUED;
        const invoiceNo = await this.documentNoService.generate(
          EDocumentType.INVOICE,
        );
        const invoicePayload: Record<string, unknown> = {
          invoiceNo,
          workOrderId,
          quotationId: quotation.id,
          workOrderNo: workOrder.workOrderNo,
          items,
          partTotal,
          laborTotal,
          serviceTotal,
          discountAmount,
          vatAmount,
          includeVat: quotation.includeVat,
          taxPercent: Number(quotation.taxPercent ?? 7),
          taxExemptReason: quotation.taxExemptReason,
          grandTotal,
          paidAmount: totalAppliedAmount,
          prepaymentAppliedAmount,
          appliedPrepayments: appliedPrepayments.map(
            ({ paymentNo, type, amount }) => ({ paymentNo, type, amount }),
          ),
          customerCreditAppliedAmount,
          appliedCustomerCredits: customerCreditAllocation.allocations.map(
            ({ creditNo, amount }) => ({ creditNo, amount }),
          ),
          status: initialStatus,
          billingParty: {
            name:
              vehicle?.billingName ||
              [vehicle?.firstname, vehicle?.lastname]
                .filter(Boolean)
                .join(' ') ||
              undefined,
            phone: vehicle?.phoneNumber,
            taxId: vehicle?.taxId,
            address: vehicle?.billingAddress,
            branchNo: vehicle?.branchNo,
          },
          vehicleSnapshot: {
            licensePlate: vehicle?.licensePlate,
            province: vehicle?.province,
            brand: vehicle?.vehicle?.brand,
            model: vehicle?.vehicle?.model,
          },
          auditEvents: [
            {
              action: 'ISSUED',
              referenceNo: invoiceNo,
              performedBy: user.publicId,
              occurredAt: new Date(),
            },
            ...appliedPrepayments.map(({ paymentNo, amount }) => ({
              action: 'PREPAYMENT_APPLIED' as const,
              referenceNo: paymentNo,
              note: `Applied credit ${amount.toFixed(2)}`,
              performedBy: user.publicId,
              occurredAt: new Date(),
            })),
            ...customerCreditAllocation.allocations.map(
              ({ creditNo, amount }) => ({
                action: 'CUSTOMER_CREDIT_APPLIED' as const,
                referenceNo: creditNo,
                note: `Applied customer credit ${amount.toFixed(2)}`,
                performedBy: user.publicId,
                occurredAt: new Date(),
              }),
            ),
          ],
        };
        const voidedInvoice = await this.findVoidedInvoiceForWorkOrder(
          workOrder,
          session,
        );
        result = voidedInvoice
          ? await this.invoiceRepository.reissueVoided(
              String(voidedInvoice._id),
              invoicePayload,
              String(voidedInvoice.invoiceNo),
              user,
              session,
            )
          : await this.invoiceRepository.create(invoicePayload, user, session);
        if (!result)
          throw new BusinessException('5001', 'Failed to create invoice');
        for (const payment of appliedPrepayments) {
          const allocated =
            await this.workOrderPaymentRepository.allocateAmount(
              payment.paymentId,
              payment.amount,
              session,
            );
          if (!allocated)
            throw new BusinessException(
              '4090',
              'Prepayment balance changed; please retry',
            );
        }
        for (const credit of customerCreditAllocation.allocations) {
          const allocated = await this.customerCreditRepository.allocateAmount(
            credit.creditId,
            {
              invoiceId: result._id.toString(),
              invoiceNo,
              amount: credit.amount,
            },
            user,
            session,
          );
          if (!allocated) {
            throw new BusinessException(
              '4090',
              'Customer credit balance changed; please retry invoicing',
            );
          }
        }
        await this.workOrderService.updateInvoice(
          workOrderId,
          result._id.toString(),
          user,
          session,
        );
        await this.accountingService.postSource(
          {
            date: new Date(),
            description: `Invoice ${invoiceNo}`,
            sourceType: 'INVOICE',
            sourceId: invoiceNo,
            createdBy: user.publicId,
            lines: this.balanceInvoiceJournal([
              { accountCode: '1200', debit: this.money(grandTotal), credit: 0 },
              ...(discountAmount > 0
                ? [
                    {
                      accountCode: '4900',
                      debit: this.money(discountAmount),
                      credit: 0,
                    },
                  ]
                : []),
              ...(partTotal > 0
                ? [
                    {
                      accountCode: '4100',
                      debit: 0,
                      credit: this.money(partTotal),
                    },
                  ]
                : []),
              ...(laborTotal > 0
                ? [
                    {
                      accountCode: '4200',
                      debit: 0,
                      credit: this.money(laborTotal),
                    },
                  ]
                : []),
              ...(serviceTotal > 0
                ? [
                    {
                      accountCode: '4300',
                      debit: 0,
                      credit: this.money(serviceTotal),
                    },
                  ]
                : []),
              ...(vatAmount > 0
                ? [
                    {
                      accountCode: '2300',
                      debit: 0,
                      credit: this.money(vatAmount),
                    },
                  ]
                : []),
              ...(prepaymentAppliedAmount > 0
                ? [
                    {
                      accountCode: '2200',
                      debit: this.money(prepaymentAppliedAmount),
                      credit: 0,
                    },
                    {
                      accountCode: '1200',
                      debit: 0,
                      credit: this.money(prepaymentAppliedAmount),
                    },
                  ]
                : []),
              ...(customerCreditAppliedAmount > 0
                ? [
                    {
                      accountCode: '2210',
                      debit: this.money(customerCreditAppliedAmount),
                      credit: 0,
                    },
                    {
                      accountCode: '1200',
                      debit: 0,
                      credit: this.money(customerCreditAppliedAmount),
                    },
                  ]
                : []),
            ]),
          },
          session,
        );
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  async getInvoice(id: string) {
    const invoice = await this.invoiceRepository.findById(id);
    if (!invoice) throw new BusinessException('4040', 'Invoice not found');
    return invoice;
  }

  async recordWorkOrderPayment(
    workOrderNo: string,
    dto: CreateWorkOrderPaymentDto,
    user: AuthUser,
  ) {
    if (dto.idempotencyKey) {
      const existing =
        await this.workOrderPaymentRepository.findByIdempotencyKey(
          dto.idempotencyKey,
        );
      if (existing) {
        this.assertPrepaymentReplayMatches(existing, workOrderNo, dto);
        return existing;
      }
    }
    const workOrder: any =
      await this.workOrderService.getWorkOrderByNo(workOrderNo);
    if (!workOrder) throw new BusinessException('4040', 'Work order not found');
    if (workOrder.billingExempt === true) {
      throw new BusinessException(
        '4001',
        'Billing-exempt warranty work orders cannot receive customer prepayments',
      );
    }
    const acceptedStatuses = new Set([
      'WAITING_ASSIGNMENT',
      'IN_PROGRESS',
      'WAITING_ADDITIONAL_APPROVAL',
      'WAITING_QC',
      'REWORK',
      'QC_APPROVED',
    ]);
    if (await this.findInvoiceForWorkOrder(workOrder)) {
      throw new BusinessException(
        '4001',
        'An invoice already exists; record this payment against the invoice balance',
      );
    }
    if (!acceptedStatuses.has(workOrder.status)) {
      throw new BusinessException(
        '4001',
        'Prepayment is available after quotation approval and before the work order is ready for delivery',
      );
    }
    const paymentNo = await this.documentNoService.generate(
      EDocumentType.PAYMENT,
    );
    const session = await this.connection.startSession();
    try {
      let result: unknown;
      await session.withTransaction(async () => {
        result = await this.workOrderPaymentRepository.create(
          {
            ...dto,
            paymentNo,
            workOrderId: workOrder._id.toString(),
            workOrderNo: workOrder.workOrderNo,
          },
          user,
          session,
        );
        await this.accountingService.postSource(
          {
            date: new Date(),
            description: `Customer prepayment ${paymentNo}`,
            sourceType: 'PREPAYMENT',
            sourceId: paymentNo,
            createdBy: user.publicId,
            lines: [
              {
                accountCode: this.cashAccount(dto.method),
                debit: dto.amount,
                credit: 0,
              },
              { accountCode: '2200', debit: 0, credit: dto.amount },
            ],
          },
          session,
        );
      });
      return result;
    } catch (error: unknown) {
      if (dto.idempotencyKey && this.isDuplicateKey(error)) {
        const existing =
          await this.workOrderPaymentRepository.findByIdempotencyKey(
            dto.idempotencyKey,
          );
        if (existing) {
          this.assertPrepaymentReplayMatches(existing, workOrderNo, dto);
          return existing;
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  getWorkOrderPayments(workOrderNo: string) {
    return this.workOrderPaymentRepository.findByWorkOrderNo(workOrderNo);
  }

  /**
   * Posts a prepayment refund. Reached only through an approved billing
   * approval request (F-063), which passes its transaction session.
   */
  async refundWorkOrderPrepayment(
    workOrderNo: string,
    paymentNo: string,
    dto: CreateRefundDto,
    user: AuthUser,
    outerSession?: ClientSession,
  ) {
    if (dto.idempotencyKey) {
      const existing =
        await this.workOrderPaymentRepository.findByRefundIdempotencyKey(
          dto.idempotencyKey,
        );
      if (existing) {
        this.assertPrepaymentRefundReplayMatches(
          existing,
          workOrderNo,
          paymentNo,
          dto,
        );
        return existing;
      }
    }
    try {
      return await this.inTransaction(outerSession, async (session) => {
        const { invoice, payment } = await this.loadRefundablePrepayment(
          workOrderNo,
          paymentNo,
          dto.amount,
          session,
        );

        const refundNo = await this.documentNoService.generate(
          EDocumentType.REFUND,
        );
        const result = await this.workOrderPaymentRepository.addRefund(
          payment._id.toString(),
          workOrderNo,
          {
            ...dto,
            method: dto.method ?? payment.method,
            refundNo,
            invoiceNo: invoice.invoiceNo,
          },
          user,
          session,
        );
        if (!result) {
          throw new BusinessException(
            '4090',
            'Prepayment surplus changed; refresh and retry the refund',
          );
        }
        await this.accountingService.postSource(
          {
            date: new Date(),
            description: `Prepayment refund ${refundNo}`,
            sourceType: 'PREPAYMENT_REFUND',
            sourceId: refundNo,
            createdBy: user.publicId,
            lines: [
              { accountCode: '2200', debit: dto.amount, credit: 0 },
              {
                accountCode: this.cashAccount(dto.method ?? payment.method),
                debit: 0,
                credit: dto.amount,
              },
            ],
          },
          session,
        );
        return result;
      });
    } catch (error: unknown) {
      if (!outerSession && dto.idempotencyKey && this.isDuplicateKey(error)) {
        const existing =
          await this.workOrderPaymentRepository.findByRefundIdempotencyKey(
            dto.idempotencyKey,
          );
        if (existing) {
          this.assertPrepaymentRefundReplayMatches(
            existing,
            workOrderNo,
            paymentNo,
            dto,
          );
          return existing;
        }
      }
      throw error;
    }
  }

  async carryWorkOrderPrepaymentToCustomerCredit(
    workOrderNo: string,
    paymentNo: string,
    dto: CreateCustomerCreditTransferDto,
    user: AuthUser,
  ) {
    if (dto.idempotencyKey) {
      const existing =
        await this.workOrderPaymentRepository.findByCreditTransferIdempotencyKey(
          dto.idempotencyKey,
        );
      if (existing) {
        this.assertCreditTransferReplayMatches(
          existing,
          workOrderNo,
          paymentNo,
          dto,
        );
        return existing;
      }
    }
    await this.customerRepository.ensureLegacyBackfill();
    const session = await this.connection.startSession();
    try {
      let result: any;
      await session.withTransaction(async () => {
        const workOrder: any = await this.workOrderService.getWorkOrderByNo(
          workOrderNo,
          session,
        );
        if (!workOrder)
          throw new BusinessException('4040', 'Work order not found');
        const invoice: any = await this.findInvoiceForWorkOrder(
          workOrder,
          session,
        );
        if (!invoice) {
          throw new BusinessException(
            '4001',
            'Prepayment surplus can only be carried forward after the final invoice is issued',
          );
        }

        const vehicle: any = workOrder.vehicleId;
        const customerIdValue = vehicle?.customerId;
        const customerId = customerIdValue?._id
          ? String(customerIdValue._id)
          : customerIdValue
            ? String(customerIdValue)
            : '';
        if (!customerId) {
          throw new BusinessException(
            '4001',
            'Link this vehicle to a customer profile before carrying a balance forward',
          );
        }

        const payment: any =
          await this.workOrderPaymentRepository.findByPaymentNo(
            paymentNo,
            workOrderNo,
            session,
          );
        if (!payment)
          throw new BusinessException('4040', 'Work order payment not found');
        const availableSurplus =
          Number(payment.amount ?? 0) -
          Number(payment.allocatedAmount ?? 0) -
          Number(payment.refundedAmount ?? 0) -
          Number(payment.creditedAmount ?? 0);
        if (dto.amount > availableSurplus + 0.005) {
          throw new BusinessException(
            '4001',
            'Credit transfer exceeds the remaining prepayment surplus',
          );
        }

        const creditNo = await this.documentNoService.generate(
          EDocumentType.CUSTOMER_CREDIT,
        );
        const credit = await this.customerCreditRepository.create(
          {
            idempotencyKey: dto.idempotencyKey,
            creditNo,
            customerId,
            sourceWorkOrderNo: workOrderNo,
            sourceInvoiceNo: invoice.invoiceNo,
            sourcePaymentNo: paymentNo,
            amount: dto.amount,
          },
          user,
          session,
        );
        if (!credit) {
          throw new BusinessException(
            '5003',
            'Failed to create customer credit',
          );
        }

        result = await this.workOrderPaymentRepository.addCreditTransfer(
          payment._id.toString(),
          workOrderNo,
          {
            idempotencyKey: dto.idempotencyKey,
            creditNo,
            amount: dto.amount,
            customerId,
            invoiceNo: invoice.invoiceNo,
          },
          user,
          session,
        );
        if (!result) {
          throw new BusinessException(
            '4090',
            'Prepayment surplus changed; refresh and retry the credit transfer',
          );
        }
        await this.accountingService.postSource(
          {
            date: new Date(),
            description: `Customer credit transfer ${creditNo}`,
            sourceType: 'CUSTOMER_CREDIT_TRANSFER',
            sourceId: creditNo,
            createdBy: user.publicId,
            lines: [
              { accountCode: '2200', debit: dto.amount, credit: 0 },
              { accountCode: '2210', debit: 0, credit: dto.amount },
            ],
          },
          session,
        );
      });
      return result;
    } catch (error: unknown) {
      if (dto.idempotencyKey && this.isDuplicateKey(error)) {
        const existing =
          await this.workOrderPaymentRepository.findByCreditTransferIdempotencyKey(
            dto.idempotencyKey,
          );
        if (existing) {
          this.assertCreditTransferReplayMatches(
            existing,
            workOrderNo,
            paymentNo,
            dto,
          );
          return existing;
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async listInvoices(
    query: InvoiceListQueryDto,
    sortBy?: SortCriterial | null,
  ) {
    return this.invoiceRepository.findAllPaginated(
      getPagination(query),
      query,
      sortBy,
    );
  }

  async getSummary() {
    return this.invoiceRepository.getSummary();
  }

  /**
   * Billing candidates with what blocks each from invoicing. Invoices,
   * tasks, quotations and part issues are loaded once for the whole list,
   * not once per work order (F-058).
   */
  async getReadyToInvoiceWorkOrders() {
    const workOrders =
      (await this.workOrderRepository.findBillingCandidates()) as unknown as IBillingCandidate[];
    if (!workOrders.length) {
      return [];
    }
    const workOrderNos = workOrders.map((workOrder) => workOrder.workOrderNo);
    const quotationIds = workOrders
      .map((workOrder) => workOrder.currentQuotationId?.toString())
      .filter((id): id is string => Boolean(id));

    const [invoices, tasks, quotations, issues] = await Promise.all([
      this.invoiceRepository.findActiveByWorkOrders(workOrders),
      this.taskService.getTasksByWorkOrderNos(workOrderNos),
      this.quotationService.getQuotationsByIds(quotationIds),
      this.partIssueRepository.getPartIssuesByWorkOrderNos(workOrderNos),
    ]);

    const invoicedIds = new Set(
      invoices.map((invoice) => invoice.workOrderId?.toString()),
    );
    const invoicedNos = new Set(invoices.map((invoice) => invoice.workOrderNo));
    const tasksByNo = groupBy(tasks, (task) => task.workOrderNo);
    const issuesByNo = groupBy(issues, (issue) => issue.workOrderNo);

    return workOrders.map((workOrder) => {
      const blockers: string[] = [];
      if (
        invoicedIds.has(workOrder._id.toString()) ||
        invoicedNos.has(workOrder.workOrderNo)
      ) {
        blockers.push('INVOICE_ALREADY_EXISTS');
      }
      const workOrderTasks: any[] = tasksByNo.get(workOrder.workOrderNo) ?? [];
      const billingTasks = getActiveRequiredExecutionTasks(workOrderTasks);
      if (!workOrderTasks.length) blockers.push('NO_TASKS');
      else if (
        !billingTasks.length ||
        billingTasks.some((task) => task.status !== ETaskStatus.FINISHED)
      ) {
        blockers.push('TASKS_NOT_FINISHED');
      }

      if (!workOrder.currentQuotationId) {
        blockers.push('NO_QUOTATION');
      } else {
        const quotation = quotations.get(
          workOrder.currentQuotationId.toString(),
        );
        if (!quotation) {
          blockers.push('QUOTATION_NOT_FOUND');
        } else if (quotation.status !== EQuotationStatus.APPROVED) {
          blockers.push('QUOTATION_NOT_APPROVED');
        } else {
          const workOrderIssues = issuesByNo.get(workOrder.workOrderNo) ?? [];
          if (hasUnresolvedPartIssues(workOrderIssues)) {
            blockers.push('PART_ISSUES_PENDING');
          } else if (!this.hasMatchingIssuedParts(workOrderIssues, quotation)) {
            blockers.push('PART_ISSUES_DO_NOT_MATCH_QUOTATION');
          }
        }
      }
      return {
        ...workOrder,
        vehicle: workOrder.vehicleId,
        canCreateInvoice: blockers.length === 0,
        blockers,
      };
    });
  }

  /**
   * Voids an invoice. Reached only through an approved billing approval
   * request (F-063), which passes its transaction session.
   */
  async voidInvoice(
    invoiceId: string,
    dto: VoidInvoiceDto,
    user: AuthUser,
    outerSession?: ClientSession,
  ) {
    return this.inTransaction(outerSession, async (session) => {
      const invoice = await this.loadVoidableInvoice(invoiceId, session);

      for (const allocation of invoice.appliedPrepayments ?? []) {
        const released =
          await this.workOrderPaymentRepository.releaseAllocatedAmount(
            allocation.paymentNo,
            Number(allocation.amount),
            session,
          );
        if (!released) {
          throw new BusinessException(
            '4090',
            'Prepayment allocation changed; refresh and retry voiding',
          );
        }
      }
      for (const allocation of invoice.appliedCustomerCredits ?? []) {
        const released = await this.customerCreditRepository.releaseAllocation(
          allocation.creditNo,
          invoice._id.toString(),
          Number(allocation.amount),
          session,
        );
        if (!released) {
          throw new BusinessException(
            '4090',
            'Customer credit allocation changed; refresh and retry voiding',
          );
        }
      }

      const result = await this.invoiceRepository.voidInvoice(
        invoiceId,
        dto.reason,
        user,
        String(invoice.invoiceNo),
        session,
      );
      if (!result) {
        throw new BusinessException(
          '4001',
          'Invoice cannot be voided in its current status',
        );
      }
      await this.accountingService.reverseSource(
        'INVOICE',
        String(invoice.invoiceNo),
        new Date(),
        user,
        session,
        invoice.createdAt,
      );
      return result;
    });
  }

  /**
   * Refunds a direct invoice payment. Reached only through an approved
   * billing approval request (F-063), which passes its transaction session.
   */
  async refundPayment(
    invoiceId: string,
    dto: CreateRefundDto,
    user: AuthUser,
    outerSession?: ClientSession,
  ) {
    if (dto.idempotencyKey) {
      const existing = await this.invoiceRepository.findRefundByIdempotencyKey(
        dto.idempotencyKey,
      );
      if (existing) {
        this.assertInvoiceRefundReplayMatches(existing, invoiceId, dto);
        return existing;
      }
    }
    try {
      return await this.inTransaction(outerSession, async (session) => {
        const invoice = await this.loadRefundableInvoice(
          invoiceId,
          dto.amount,
          session,
        );
        const refundedAmount = Number(
          (Number(invoice.refundedAmount ?? 0) + dto.amount).toFixed(2),
        );
        const netPaidAmount = Number(invoice.paidAmount ?? 0) - refundedAmount;
        const status =
          netPaidAmount <= 0.005
            ? EInvoiceStatus.REFUNDED
            : netPaidAmount >= Number(invoice.grandTotal ?? 0) - 0.005
              ? EInvoiceStatus.PAID
              : EInvoiceStatus.PARTIALLY_PAID;
        const refundNo = await this.documentNoService.generate(
          EDocumentType.REFUND,
        );
        const result = await this.invoiceRepository.addRefund(
          invoiceId,
          { ...dto, method: dto.method ?? EPaymentMethod.CASH, refundNo },
          refundedAmount,
          status,
          user,
          session,
        );
        if (!result)
          throw new BusinessException('5003', 'Failed to record refund');
        await this.accountingService.postSource(
          {
            date: new Date(),
            description: `Invoice refund ${refundNo}`,
            sourceType: 'INVOICE_REFUND',
            sourceId: refundNo,
            createdBy: user.publicId,
            lines: [
              { accountCode: '1200', debit: dto.amount, credit: 0 },
              {
                accountCode: this.cashAccount(
                  dto.method ?? EPaymentMethod.CASH,
                ),
                debit: 0,
                credit: dto.amount,
              },
            ],
          },
          session,
        );
        return result;
      });
    } catch (error: unknown) {
      if (!outerSession && dto.idempotencyKey && this.isDuplicateKey(error)) {
        const existing =
          await this.invoiceRepository.findRefundByIdempotencyKey(
            dto.idempotencyKey,
          );
        if (existing) {
          this.assertInvoiceRefundReplayMatches(existing, invoiceId, dto);
          return existing;
        }
      }
      throw error;
    }
  }

  async getReceipt(invoiceId: string) {
    const invoice: any = await this.getInvoice(invoiceId);
    if (Number(invoice.paidAmount ?? 0) <= 0)
      throw new BusinessException('4001', 'Receipt is available after payment');
    const paymentNo =
      invoice.payments?.[invoice.payments.length - 1]?.paymentNo;
    if (!paymentNo) {
      throw new BusinessException(
        '4001',
        'This invoice was settled with prepayment or customer credit; use the source receipt and invoice',
      );
    }
    return this.getPaymentReceipt(paymentNo);
  }

  async getPrintableReceipt(invoiceId: string, size?: string) {
    const receipt = await this.getReceipt(invoiceId);
    return this.getPrintableReceiptByData(receipt, size);
  }

  async getPrintableInvoice(invoiceId: string) {
    const invoice: any = await this.getInvoice(invoiceId);
    const sellerProfile: any =
      await this.accountingService.getTaxInvoiceProfileForDocument();
    const hasSellerTaxProfile = Boolean(
      sellerProfile?.sellerName &&
        sellerProfile?.taxId &&
        sellerProfile?.branchNo &&
        sellerProfile?.address,
    );
    const hasCustomerTaxDetails = Boolean(
      invoice.billingParty?.name && invoice.billingParty?.address,
    );
    const canPrintTaxInvoice = hasSellerTaxProfile && hasCustomerTaxDetails;
    const escapeHtml = (value: unknown) =>
      String(value ?? '').replace(
        /[&<>'"]/g,
        (char) =>
          ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            "'": '&#39;',
            '"': '&quot;',
          })[char] as string,
      );
    const currency = (value: unknown) =>
      Number(value ?? 0).toLocaleString('th-TH', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    const issuedAt = invoice.createdAt
      ? new Intl.DateTimeFormat('th-TH', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(invoice.createdAt))
      : '-';
    const statusLabel: Record<string, string> = {
      ISSUED: 'รอชำระเงิน',
      PARTIALLY_PAID: 'ชำระบางส่วน',
      PAID: 'ชำระครบแล้ว',
      VOID: 'ยกเลิกเอกสาร',
      PARTIALLY_REFUNDED: 'คืนเงินบางส่วน',
      REFUNDED: 'คืนเงินแล้ว',
    };
    const itemTypeLabel: Record<string, string> = {
      PART: 'อะไหล่',
      LABOR: 'ค่าแรง',
      SERVICE: 'บริการ',
    };
    const billingAddress = [
      invoice.billingParty?.address,
      invoice.billingParty?.branchNo
        ? invoice.billingParty.branchNo === '00000'
          ? 'สำนักงานใหญ่'
          : `สาขา ${invoice.billingParty.branchNo}`
        : undefined,
    ]
      .filter(Boolean)
      .join(' · ');
    const sellerBranchLabel =
      sellerProfile?.branchNo === '00000'
        ? 'สำนักงานใหญ่'
        : `สาขา ${sellerProfile?.branchNo ?? '-'}`;
    const subtotal =
      Number(invoice.partTotal ?? 0) +
      Number(invoice.laborTotal ?? 0) +
      Number(invoice.serviceTotal ?? 0);
    const prepaymentAppliedAmount = Number(
      invoice.prepaymentAppliedAmount ?? 0,
    );
    const customerCreditAppliedAmount = Number(
      invoice.customerCreditAppliedAmount ?? 0,
    );
    const outstandingAmount = Math.max(
      0,
      Number(invoice.grandTotal ?? 0) - Number(invoice.paidAmount ?? 0),
    );
    const itemRows = (invoice.items ?? [])
      .map(
        (item: any, index: number) => `
          <tr>
            <td class="item-index">${index + 1}</td>
            <td>
              <strong>${escapeHtml(item.description)}</strong>
              <small>${escapeHtml(item.sku || itemTypeLabel[item.itemType] || '')}</small>
            </td>
            <td class="number">${escapeHtml(item.quantity)}</td>
            <td class="number">${currency(item.unitPrice)}</td>
            <td class="number amount">${currency(item.totalAmount)}</td>
          </tr>`,
      )
      .join('');

    return `<!doctype html>
      <html lang="th">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Invoice ${escapeHtml(invoice.invoiceNo)}</title>
          <style>
            @page { size: A4; margin: 12mm; }
            * { box-sizing: border-box; }
            body { margin: 0; background: #e8edf3; color: #172033; font-family: 'Sarabun', 'Noto Sans Thai', Tahoma, Arial, sans-serif; font-size: 13px; line-height: 1.45; }
            .toolbar { width: 210mm; margin: 18px auto 10px; display: flex; justify-content: flex-end; }
            .print-button { border: 0; border-radius: 9px; background: #0f9d6e; color: #fff; cursor: pointer; font: inherit; font-weight: 700; padding: 10px 18px; box-shadow: 0 4px 12px rgba(15, 157, 110, .2); }
            .paper { position: relative; width: 210mm; min-height: 297mm; margin: 0 auto 24px; padding: 17mm 16mm 14mm; background: #fff; box-shadow: 0 10px 32px rgba(15, 23, 42, .14); overflow: hidden; }
            .paper::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 7px; background: linear-gradient(90deg, #059669, #14b8a6); }
            .heading { display: flex; justify-content: space-between; gap: 24px; padding-bottom: 22px; border-bottom: 1px solid #dbe4ef; }
            .brand { display: flex; align-items: center; gap: 12px; }
            .brand-mark { display: grid; width: 42px; height: 42px; place-items: center; border-radius: 13px; background: #e8faf2; color: #07865f; font-size: 20px; font-weight: 800; }
            .brand-name { margin: 0; color: #101828; font-size: 19px; font-weight: 800; letter-spacing: -.4px; }
            .brand-subtitle { margin: 2px 0 0; color: #667085; font-size: 11px; }
            .document-title { text-align: right; }
            .document-title h1 { margin: 0; color: #0f172a; font-size: 27px; letter-spacing: .8px; line-height: 1; }
            .document-title p { margin: 6px 0 0; color: #667085; font-size: 11px; }
            .status { display: inline-block; margin-top: 9px; border-radius: 999px; background: #eafaf2; color: #047857; font-size: 10px; font-weight: 800; letter-spacing: .3px; padding: 4px 9px; }
            .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin: 22px 0; }
            .info-card { min-height: 118px; padding: 15px; border: 1px solid #dce5ef; border-radius: 12px; background: #fcfdff; }
            .info-card h2 { margin: 0 0 10px; color: #0f9d6e; font-size: 10px; font-weight: 800; letter-spacing: 1px; text-transform: uppercase; }
            .info-card strong { display: block; color: #172033; font-size: 14px; }
            .info-card p { margin: 3px 0 0; color: #526176; font-size: 11px; }
            .invoice-meta { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 18px; margin: 6px 0 0; }
            .invoice-meta div { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px dashed #dce5ef; padding: 4px 0; color: #667085; font-size: 11px; }
            .invoice-meta b { color: #344054; font-weight: 700; text-align: right; }
            table { width: 100%; border-collapse: collapse; }
            thead th { background: #0f766e; color: #fff; font-size: 10px; font-weight: 700; letter-spacing: .25px; padding: 10px 9px; text-align: left; }
            thead th:first-child { border-radius: 8px 0 0 8px; text-align: center; }
            thead th:last-child { border-radius: 0 8px 8px 0; }
            tbody td { border-bottom: 1px solid #e7edf4; padding: 11px 9px; vertical-align: top; }
            tbody tr:nth-child(even) { background: #f9fbfd; }
            tbody strong { display: block; color: #172033; font-size: 12px; }
            tbody small { display: block; margin-top: 2px; color: #7b8798; font-size: 10px; }
            .item-index { width: 32px; color: #7b8798; text-align: center; }
            .number { text-align: right; white-space: nowrap; }
            .amount { color: #0f172a; font-weight: 700; }
            .summary-wrap { display: flex; justify-content: flex-end; margin-top: 18px; }
            .summary { width: 280px; }
            .summary-row { display: flex; justify-content: space-between; gap: 16px; padding: 5px 2px; color: #526176; }
            .summary-row b { color: #344054; }
            .summary-row.discount b { color: #d92d20; }
            .grand-total { display: flex; justify-content: space-between; gap: 16px; margin-top: 7px; border-radius: 10px; background: #e8faf2; color: #065f46; font-size: 15px; font-weight: 800; padding: 11px 12px; }
            .paid-note { margin-top: 20px; border: 1px solid #b7ebd3; border-radius: 10px; background: #f0fdf7; color: #16634a; padding: 11px 13px; font-size: 11px; }
            .footer { position: absolute; right: 16mm; bottom: 11mm; left: 16mm; display: flex; justify-content: space-between; border-top: 1px solid #dce5ef; color: #98a2b3; font-size: 9px; padding-top: 9px; }
            @media print { body { background: #fff; } .toolbar { display: none; } .paper { width: auto; min-height: 0; margin: 0; padding: 5mm 4mm 14mm; box-shadow: none; } }
          </style>
        </head>
        <body>
          <div class="toolbar"><button class="print-button" onclick="window.print()">พิมพ์เอกสาร</button></div>
          <main class="paper">
            <header class="heading">
              <div class="brand"><div class="brand-mark">A</div><div><p class="brand-name">${escapeHtml(hasSellerTaxProfile ? sellerProfile.sellerName : 'AutoServicePro')}</p><p class="brand-subtitle">${hasSellerTaxProfile ? `เลขประจำตัวผู้เสียภาษี ${escapeHtml(sellerProfile.taxId)} · ${escapeHtml(sellerBranchLabel)}` : 'Automotive Workshop ERP'}</p>${hasSellerTaxProfile ? `<p class="brand-subtitle">${escapeHtml(sellerProfile.address)}${sellerProfile.phone ? ` · โทร. ${escapeHtml(sellerProfile.phone)}` : ''}</p>` : ''}</div></div>
              <div class="document-title"><h1>${canPrintTaxInvoice ? 'TAX INVOICE' : 'INVOICE'}</h1><p>${canPrintTaxInvoice ? 'ใบกำกับภาษี / ใบแจ้งหนี้' : 'ใบแจ้งหนี้ (ไม่ใช่ใบกำกับภาษี)'}</p><span class="status">${escapeHtml(statusLabel[invoice.status] || invoice.status)}</span></div>
            </header>
            ${!canPrintTaxInvoice ? `<p class="paid-note" style="border-color:#fcd34d;background:#fffbeb;color:#92400e"><strong>${!hasSellerTaxProfile ? 'ยังไม่ได้ตั้งค่าข้อมูลผู้ขายสำหรับใบกำกับภาษี' : 'ยังขาดข้อมูลผู้รับใบกำกับภาษี'}</strong> · ${!hasSellerTaxProfile ? 'ACC ให้บันทึกชื่อ เลขผู้เสียภาษี สาขา และที่อยู่ในหน้าบัญชี' : 'กรอกชื่อลูกค้าและที่อยู่สำหรับออกเอกสารภาษี'}</p>` : ''}
            <section class="parties">
              <article class="info-card"><h2>Billing to</h2><strong>${escapeHtml(invoice.billingParty?.name || '-')}</strong><p>${escapeHtml(invoice.billingParty?.phone || '')}</p><p>${escapeHtml(invoice.billingParty?.taxId ? `เลขประจำตัวผู้เสียภาษี ${invoice.billingParty.taxId}` : '')}</p><p>${escapeHtml(billingAddress)}</p></article>
              <article class="info-card"><h2>Vehicle & document</h2><strong>${escapeHtml(invoice.vehicleSnapshot?.licensePlate || '-')} ${escapeHtml(invoice.vehicleSnapshot?.province || '')}</strong><p>${escapeHtml([invoice.vehicleSnapshot?.brand, invoice.vehicleSnapshot?.model].filter(Boolean).join(' ') || 'ไม่ระบุรุ่นรถ')}</p><div class="invoice-meta"><div><span>เลขที่ Invoice</span><b>${escapeHtml(invoice.invoiceNo)}</b></div><div><span>เลขที่ใบงาน</span><b>${escapeHtml(invoice.workOrderNo)}</b></div><div><span>วันที่ออกเอกสาร</span><b>${escapeHtml(issuedAt)}</b></div><div><span>สถานะ</span><b>${escapeHtml(statusLabel[invoice.status] || invoice.status)}</b></div></div></article>
            </section>
            <table><thead><tr><th>#</th><th>รายการ</th><th class="number">จำนวน</th><th class="number">ราคา/หน่วย</th><th class="number">จำนวนเงิน</th></tr></thead><tbody>${itemRows || '<tr><td colspan="5" style="text-align:center;color:#667085">ไม่มีรายการ</td></tr>'}</tbody></table>
            <section class="summary-wrap"><div class="summary"><div class="summary-row"><span>ยอดรวมก่อนส่วนลด</span><b>${currency(subtotal)}</b></div><div class="summary-row discount"><span>ส่วนลด</span><b>− ${currency(invoice.discountAmount)}</b></div><div class="summary-row"><span>${invoice.includeVat === false ? 'ยกเว้นภาษีมูลค่าเพิ่ม' : `ภาษีมูลค่าเพิ่ม (VAT ${Number(invoice.taxPercent ?? 7)}%)`}</span><b>${currency(invoice.vatAmount)}</b></div>${invoice.includeVat === false && invoice.taxExemptReason ? `<div class="summary-row"><span>เหตุผลยกเว้น</span><b>${escapeHtml(invoice.taxExemptReason)}</b></div>` : ''}<div class="grand-total"><span>ยอดสุทธิ</span><span>฿ ${currency(invoice.grandTotal)}</span></div>${prepaymentAppliedAmount > 0 ? `<div class="summary-row" style="margin-top:8px"><span>เครดิตมัดจำ/ชำระระหว่างซ่อม</span><b style="color:#0284c7">− ${currency(prepaymentAppliedAmount)}</b></div>` : ''}${customerCreditAppliedAmount > 0 ? `<div class="summary-row"><span>เครดิตลูกค้าจากใบงานก่อนหน้า</span><b style="color:#4f46e5">− ${currency(customerCreditAppliedAmount)}</b></div>` : ''}<div class="summary-row" style="border-top:1px solid #dce5ef;margin-top:6px;padding-top:9px"><span>ยอดคงเหลือที่ต้องชำระ</span><b style="font-size:14px;color:${outstandingAmount > 0 ? '#b45309' : '#047857'}">฿ ${currency(outstandingAmount)}</b></div></div></section>
            ${invoice.status === 'PAID' ? '<div class="paid-note"><strong>ชำระเงินครบถ้วนแล้ว</strong> · พร้อมนัดส่งมอบรถและปิดใบสั่งงาน</div>' : ''}
            <footer class="footer"><span>เอกสารนี้สร้างจากระบบ AutoServicePro</span><span>Invoice ${escapeHtml(invoice.invoiceNo)}</span></footer>
          </main>
        </body>
      </html>`;
  }

  async getServiceHistory(invoiceId: string) {
    const invoice: any = await this.getInvoice(invoiceId);
    const history = await this.serviceHistoryRepository.findByWorkOrder(
      invoice.workOrderId.toString(),
    );
    if (!history)
      throw new BusinessException('4040', 'Service history not found');
    return history;
  }

  /** Newest first, each with the name of the user who did it. */
  async getAuditEvents(invoiceId: string): Promise<IInvoiceAuditEventView[]> {
    const invoice = await this.getInvoice(invoiceId);
    const events = [...(invoice.auditEvents ?? [])].sort(
      (a, b) =>
        new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
    );
    const performerIds = [
      ...new Set(events.map((event) => event.performedBy).filter(isPresent)),
    ];
    const names =
      await this.usersRepository.findDisplayNamesByPublicIds(performerIds);
    return events.map((event) => ({
      ...event,
      performedByName: event.performedBy
        ? names.get(event.performedBy)
        : undefined,
    }));
  }

  async listPayments(query: PaymentListQueryDto) {
    const pagination = getPagination(query);
    const sourcePagination = {
      ...pagination,
      page: 1,
      limit: pagination.skip + pagination.limit,
      skip: 0,
    };
    const [invoicePayments, prepayments] = await Promise.all([
      this.invoiceRepository.findPaymentsPaginated(sourcePagination, query),
      this.workOrderPaymentRepository.findPaymentsPaginated(
        sourcePagination,
        query,
      ),
    ]);
    const data = [...invoicePayments.data, ...prepayments.data]
      .map((payment: any) => ({ source: 'INVOICE', ...payment }))
      .sort((left: any, right: any) => {
        const dateDifference =
          new Date(right.paidAt ?? 0).getTime() -
          new Date(left.paidAt ?? 0).getTime();
        return (
          dateDifference ||
          String(right.paymentNo).localeCompare(String(left.paymentNo))
        );
      })
      .slice(pagination.skip, pagination.skip + pagination.limit);
    const total = invoicePayments.total + prepayments.total;
    return {
      page: pagination.page,
      limit: pagination.limit,
      total,
      totalPages: Math.ceil(total / pagination.limit),
      data: await this.withReceiverNames(data),
    };
  }

  /** Adds receivedByName to each payment, resolving every receiver in one query. */
  private async withReceiverNames<T extends { receivedBy?: string }>(
    payments: T[],
  ): Promise<Array<T & { receivedByName?: string }>> {
    const receiverIds = [
      ...new Set(
        payments.map((payment) => payment.receivedBy).filter(isPresent),
      ),
    ];
    const names =
      await this.usersRepository.findDisplayNamesByPublicIds(receiverIds);
    return payments.map((payment) => ({
      ...payment,
      receivedByName: payment.receivedBy
        ? names.get(payment.receivedBy)
        : undefined,
    }));
  }

  async getPaymentSummary(query: PaymentListQueryDto) {
    const [invoiceSummary, prepaymentSummary] = await Promise.all([
      this.invoiceRepository.getPaymentsSummary(query),
      this.workOrderPaymentRepository.getPaymentsSummary(query),
    ]);
    const summaries = [invoiceSummary, prepaymentSummary];
    const seriesByPeriod = new Map<
      string,
      { amount: number; transactions: number }
    >();
    const methods = new Map<string, { amount: number; transactions: number }>();
    for (const summary of summaries) {
      for (const item of summary.series) {
        const current = seriesByPeriod.get(item.period) ?? {
          amount: 0,
          transactions: 0,
        };
        seriesByPeriod.set(item.period, {
          amount: current.amount + Number(item.amount ?? 0),
          transactions: current.transactions + Number(item.transactions ?? 0),
        });
      }
      for (const item of summary.byMethod) {
        const current = methods.get(item.method) ?? {
          amount: 0,
          transactions: 0,
        };
        methods.set(item.method, {
          amount: current.amount + Number(item.amount ?? 0),
          transactions: current.transactions + Number(item.transactions ?? 0),
        });
      }
    }
    const interval = query.chartInterval ?? 'day';
    const intervalLimit = interval === 'day' ? 14 : 12;
    const series = Array.from(seriesByPeriod.entries())
      .map(([period, values]) => ({ period, ...values }))
      .sort((left, right) => left.period.localeCompare(right.period))
      .slice(-intervalLimit);
    const totalAmount = summaries.reduce(
      (sum, item) => sum + Number(item.totalAmount ?? 0),
      0,
    );
    const latestPaymentAt = summaries
      .map((item) => item.latestPaymentAt)
      .filter((value): value is string | Date => Boolean(value))
      .sort((left, right) => {
        const leftTime =
          left instanceof Date ? left.getTime() : new Date(left).getTime();
        const rightTime =
          right instanceof Date ? right.getTime() : new Date(right).getTime();
        return rightTime - leftTime;
      })[0];
    return {
      interval,
      totalAmount,
      totalTransactions: summaries.reduce(
        (sum, item) => sum + Number(item.totalTransactions ?? 0),
        0,
      ),
      averagePeriodAmount: series.length
        ? Number(
            (
              series.reduce((sum, item) => sum + item.amount, 0) / series.length
            ).toFixed(2),
          )
        : 0,
      latestPaymentAt,
      series,
      byMethod: Array.from(methods.entries())
        .map(([method, values]) => ({ method, ...values }))
        .sort((left, right) => right.amount - left.amount),
    };
  }

  async getPaymentReceipt(paymentNo: string) {
    const invoice: any =
      await this.invoiceRepository.findPaymentByNo(paymentNo);
    if (invoice) {
      const payment = invoice.payments?.find(
        (item: any) => item.paymentNo === paymentNo,
      );
      if (!payment) throw new BusinessException('4040', 'Payment not found');
      return {
        receiptNo: payment.paymentNo,
        invoiceId: invoice._id,
        invoiceNo: invoice.invoiceNo,
        workOrderNo: invoice.workOrderNo,
        billingParty: invoice.billingParty,
        vehicleSnapshot: invoice.vehicleSnapshot,
        payment,
        issuedAt: payment.paidAt,
      };
    }

    const payment: any =
      await this.workOrderPaymentRepository.findByPaymentNo(paymentNo);
    if (!payment) throw new BusinessException('4040', 'Payment not found');
    const workOrder: any = await this.workOrderService.getWorkOrderByNo(
      payment.workOrderNo,
    );
    const linkedInvoice: any = await this.findInvoiceForWorkOrder(workOrder);
    const vehicle = workOrder.vehicleId;
    return {
      receiptNo: payment.paymentNo,
      invoiceId: linkedInvoice?._id,
      invoiceNo: linkedInvoice?.invoiceNo ?? 'ก่อนออก Invoice',
      workOrderNo: payment.workOrderNo,
      billingParty: linkedInvoice?.billingParty ?? {
        name:
          vehicle?.billingName ||
          [vehicle?.firstname, vehicle?.lastname].filter(Boolean).join(' ') ||
          undefined,
        phone: vehicle?.phoneNumber,
        taxId: vehicle?.taxId,
        address: vehicle?.billingAddress,
        branchNo: vehicle?.branchNo,
      },
      vehicleSnapshot: linkedInvoice?.vehicleSnapshot ?? {
        licensePlate: vehicle?.licensePlate,
        province: vehicle?.province,
        brand: vehicle?.vehicle?.brand,
        model: vehicle?.vehicle?.model,
      },
      payment,
      issuedAt: payment.paidAt,
    };
  }

  async getPrintablePaymentReceipt(paymentNo: string, size?: string) {
    const receipt = await this.getPaymentReceipt(paymentNo);
    return this.getPrintableReceiptByData(receipt, size);
  }

  async receivePayment(
    invoiceId: string,
    dto: CreatePaymentDto,
    user: AuthUser,
  ) {
    const session = await this.connection.startSession();
    try {
      let result: any;
      await session.withTransaction(async () => {
        if (dto.idempotencyKey) {
          const existing =
            await this.invoiceRepository.findPaymentByIdempotencyKey(
              dto.idempotencyKey,
              session,
            );
          if (existing) {
            this.assertInvoicePaymentReplayMatches(existing, invoiceId, dto);
            result = existing;
            return;
          }
        }
        const invoice: any = await this.invoiceRepository.findById(
          invoiceId,
          session,
        );
        if (!invoice) throw new BusinessException('4040', 'Invoice not found');
        if (invoice.status === EInvoiceStatus.VOID)
          throw new BusinessException(
            '4001',
            'Void invoice cannot receive payment',
          );
        const refundedAmount = Number(invoice.refundedAmount ?? 0);
        const outstanding = Math.max(
          0,
          Number(invoice.grandTotal) -
            Number(invoice.paidAmount ?? 0) +
            refundedAmount,
        );
        if (dto.amount > outstanding + 0.005)
          throw new BusinessException(
            '4001',
            'Payment exceeds invoice balance',
          );
        const paidAmount = Number(
          (Number(invoice.paidAmount ?? 0) + dto.amount).toFixed(2),
        );
        const netPaidAmount = paidAmount - refundedAmount;
        const status =
          netPaidAmount >= Number(invoice.grandTotal)
            ? EInvoiceStatus.PAID
            : netPaidAmount > 0
              ? EInvoiceStatus.PARTIALLY_PAID
              : EInvoiceStatus.ISSUED;
        const paymentNo = await this.documentNoService.generate(
          EDocumentType.PAYMENT,
        );
        result = await this.invoiceRepository.addPayment(
          invoiceId,
          { ...dto, paymentNo },
          paidAmount,
          status,
          user,
          session,
        );
        if (!result)
          throw new BusinessException('5002', 'Failed to record payment');
        await this.accountingService.postSource(
          {
            date: new Date(),
            description: `Invoice payment ${paymentNo}`,
            sourceType: 'INVOICE_PAYMENT',
            sourceId: paymentNo,
            createdBy: user.publicId,
            lines: [
              {
                accountCode: this.cashAccount(dto.method),
                debit: dto.amount,
                credit: 0,
              },
              { accountCode: '1200', debit: 0, credit: dto.amount },
            ],
          },
          session,
        );
      });
      return result;
    } catch (error: unknown) {
      if (dto.idempotencyKey && this.isDuplicateKey(error)) {
        const existing =
          await this.invoiceRepository.findPaymentByIdempotencyKey(
            dto.idempotencyKey,
          );
        if (existing) {
          this.assertInvoicePaymentReplayMatches(existing, invoiceId, dto);
          return existing;
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  private assertInvoicePaymentReplayMatches(
    invoice: any,
    invoiceId: string,
    dto: CreatePaymentDto,
  ): void {
    const payment = invoice.payments?.find(
      (item: { idempotencyKey?: string }) =>
        item.idempotencyKey === dto.idempotencyKey,
    );
    if (
      String(invoice._id) !== String(invoiceId) ||
      !payment ||
      !this.paymentRequestMatches(payment, dto)
    ) {
      throw new BusinessException(
        '4090',
        'Idempotency key was already used for a different payment',
      );
    }
  }

  private assertPrepaymentReplayMatches(
    payment: any,
    workOrderNo: string,
    dto: CreateWorkOrderPaymentDto,
  ): void {
    if (
      payment.isDeleted ||
      payment.workOrderNo !== workOrderNo ||
      payment.type !== dto.type ||
      !this.paymentRequestMatches(payment, dto)
    ) {
      throw new BusinessException(
        '4090',
        'Idempotency key was already used for a different payment',
      );
    }
  }

  private assertPrepaymentRefundReplayMatches(
    payment: any,
    workOrderNo: string,
    paymentNo: string,
    dto: CreateRefundDto,
  ): void {
    const refund = payment.refunds?.find(
      (item: { idempotencyKey?: string }) =>
        item.idempotencyKey === dto.idempotencyKey,
    );
    if (
      payment.workOrderNo !== workOrderNo ||
      payment.paymentNo !== paymentNo ||
      !refund ||
      toMinorUnits(refund.amount) !== toMinorUnits(dto.amount) ||
      refund.reason !== dto.reason ||
      refund.method !== (dto.method ?? payment.method)
    ) {
      throw new BusinessException(
        '4090',
        'Idempotency key was already used for a different refund',
      );
    }
  }

  private assertInvoiceRefundReplayMatches(
    invoice: any,
    invoiceId: string,
    dto: CreateRefundDto,
  ): void {
    const refund = invoice.refunds?.find(
      (item: { idempotencyKey?: string }) =>
        item.idempotencyKey === dto.idempotencyKey,
    );
    if (
      String(invoice._id) !== String(invoiceId) ||
      !refund ||
      toMinorUnits(refund.amount) !== toMinorUnits(dto.amount) ||
      refund.reason !== dto.reason ||
      refund.method !== (dto.method ?? EPaymentMethod.CASH)
    ) {
      throw new BusinessException(
        '4090',
        'Idempotency key was already used for a different refund',
      );
    }
  }

  private assertCreditTransferReplayMatches(
    payment: any,
    workOrderNo: string,
    paymentNo: string,
    dto: CreateCustomerCreditTransferDto,
  ): void {
    const transfer = payment.creditTransfers?.find(
      (item: { idempotencyKey?: string }) =>
        item.idempotencyKey === dto.idempotencyKey,
    );
    if (
      payment.workOrderNo !== workOrderNo ||
      payment.paymentNo !== paymentNo ||
      !transfer ||
      toMinorUnits(transfer.amount) !== toMinorUnits(dto.amount)
    ) {
      throw new BusinessException(
        '4090',
        'Idempotency key was already used for a different credit transfer',
      );
    }
  }

  private paymentRequestMatches(
    existing: {
      amount: number;
      method: EPaymentMethod;
      reference?: string;
      note?: string;
    },
    dto: CreatePaymentDto,
  ): boolean {
    return (
      toMinorUnits(existing.amount) === toMinorUnits(dto.amount) &&
      existing.method === dto.method &&
      (existing.reference ?? undefined) === (dto.reference ?? undefined) &&
      (existing.note ?? undefined) === (dto.note ?? undefined)
    );
  }

  private isDuplicateKey(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    );
  }

  private cashAccount(method: EPaymentMethod): string {
    return method === EPaymentMethod.CASH ? '1000' : '1100';
  }

  /**
   * Checks made when a void is requested and again when it is approved, so
   * both steps apply the same rule.
   */
  async loadVoidableInvoice(
    invoiceId: string,
    session?: ClientSession,
  ): Promise<IBillingInvoice> {
    const invoice: IBillingInvoice | null =
      await this.invoiceRepository.findById(invoiceId, session);
    if (!invoice) throw new BusinessException('4040', 'Invoice not found');
    if (invoice.status === EInvoiceStatus.VOID) {
      throw new BusinessException('4090', 'Invoice is already void');
    }
    if (
      this.getDirectPaymentAmount(invoice) > 0.005 ||
      Number(invoice.refundedAmount ?? 0) > 0.005
    ) {
      throw new BusinessException(
        '4001',
        'Invoice with direct payment or refund cannot be voided; use refund flow',
      );
    }
    return invoice;
  }

  async loadRefundableInvoice(
    invoiceId: string,
    amount: number,
    session?: ClientSession,
  ): Promise<IBillingInvoice> {
    const invoice: IBillingInvoice | null =
      await this.invoiceRepository.findById(invoiceId, session);
    if (!invoice) throw new BusinessException('4040', 'Invoice not found');
    const refundable =
      this.getDirectPaymentAmount(invoice) -
      Number(invoice.refundedAmount ?? 0);
    if (amount > refundable + 0.005) {
      throw new BusinessException('4001', 'Refund exceeds refundable amount');
    }
    return invoice;
  }

  async loadRefundablePrepayment(
    workOrderNo: string,
    paymentNo: string,
    amount: number,
    session?: ClientSession,
  ): Promise<{ invoice: IBillingInvoice; payment: IBillingPrepayment }> {
    const workOrder = await this.workOrderService.getWorkOrderByNo(
      workOrderNo,
      session,
    );
    if (!workOrder) throw new BusinessException('4040', 'Work order not found');
    const invoice: IBillingInvoice | null = await this.findInvoiceForWorkOrder(
      workOrder,
      session,
    );
    if (!invoice) {
      throw new BusinessException(
        '4001',
        'Prepayment surplus can only be refunded after the final invoice is issued',
      );
    }
    const payment: IBillingPrepayment | null =
      await this.workOrderPaymentRepository.findByPaymentNo(
        paymentNo,
        workOrderNo,
        session,
      );
    if (!payment)
      throw new BusinessException('4040', 'Work order payment not found');
    const refundable =
      Number(payment.amount ?? 0) -
      Number(payment.allocatedAmount ?? 0) -
      Number(payment.refundedAmount ?? 0) -
      Number(payment.creditedAmount ?? 0);
    if (amount > refundable + 0.005) {
      throw new BusinessException(
        '4001',
        'Refund exceeds the unallocated prepayment surplus',
      );
    }
    return { invoice, payment };
  }

  private getDirectPaymentAmount(invoice: {
    payments?: Array<{ amount?: number }>;
  }): number {
    return (invoice.payments ?? []).reduce(
      (sum, payment) => sum + Number(payment.amount ?? 0),
      0,
    );
  }

  /** Runs work in the caller's transaction, or in a new one. */
  private async inTransaction<T>(
    outerSession: ClientSession | undefined,
    work: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    if (outerSession) return work(outerSession);
    const session = await this.connection.startSession();
    try {
      return await session.withTransaction(() => work(session));
    } finally {
      await session.endSession();
    }
  }

  private money(amount: number): number {
    return roundMoney(amount);
  }

  private balanceInvoiceJournal(lines: JournalLine[]): JournalLine[] {
    const debitCents = lines.reduce(
      (sum, line) => sum + toMinorUnits(line.debit),
      0,
    );
    const creditCents = lines.reduce(
      (sum, line) => sum + toMinorUnits(line.credit),
      0,
    );
    const difference = creditCents - debitCents;
    if (Math.abs(difference) > 2) {
      throw new BusinessException(
        '4001',
        'Invoice amounts do not balance for accounting',
      );
    }
    if (difference !== 0) {
      lines.push({
        accountCode: '6990',
        debit: difference > 0 ? difference / 100 : 0,
        credit: difference < 0 ? -difference / 100 : 0,
      });
    }
    return lines;
  }

  private async findInvoiceForWorkOrder(
    workOrder: { _id: { toString(): string }; workOrderNo: string },
    session?: ClientSession,
  ) {
    const invoiceById = await this.invoiceRepository.findByWorkOrderId(
      workOrder._id.toString(),
      session,
    );
    if (invoiceById) return invoiceById;

    return this.invoiceRepository.findByWorkOrderNo(
      workOrder.workOrderNo,
      session,
    );
  }

  private async findVoidedInvoiceForWorkOrder(
    workOrder: { _id: { toString(): string }; workOrderNo: string },
    session?: ClientSession,
  ) {
    const invoiceById = await this.invoiceRepository.findVoidedByWorkOrderId(
      workOrder._id.toString(),
      session,
    );
    if (invoiceById) return invoiceById;

    return this.invoiceRepository.findVoidedByWorkOrderNo(
      workOrder.workOrderNo,
      session,
    );
  }

  private hasMatchingIssuedParts(issues: any[], quotation: any) {
    const issuedParts = aggregateBillableIssuedParts(issues);
    const quotedQuantityByProduct = new Map<string, number>();
    for (const quoteItem of quotation.items ?? []) {
      if (quoteItem.itemType !== EQuotationItemType.PART) continue;
      const key = quoteItem.productId?.toString() ?? '';
      quotedQuantityByProduct.set(
        key,
        (quotedQuantityByProduct.get(key) ?? 0) + Number(quoteItem.quantity),
      );
    }
    for (const [productId, quotedQuantity] of quotedQuantityByProduct) {
      const issuedQuantity = issuedParts.get(productId)?.quantity;
      if (
        issuedQuantity === undefined ||
        issuedQuantity > quotedQuantity + 0.005
      ) {
        return false;
      }
      issuedParts.delete(productId);
    }
    return issuedParts.size === 0;
  }

  private getVehicleId(vehicle: unknown): string {
    if (vehicle && typeof vehicle === 'object' && '_id' in vehicle) {
      return String((vehicle as { _id: unknown })._id);
    }

    return String(vehicle);
  }

  private async getPrintableReceiptByData(receipt: any, size?: string) {
    const escapeHtml = (value: unknown) =>
      String(value ?? '').replace(
        /[&<>'"]/g,
        (char) =>
          ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            "'": '&#39;',
            '"': '&quot;',
          })[char] as string,
      );
    const currency = (value: unknown) =>
      Number(value ?? 0).toLocaleString('th-TH', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    const formatDate = (value: unknown) =>
      value
        ? new Intl.DateTimeFormat('th-TH', {
            dateStyle: 'long',
            timeStyle: 'short',
            timeZone: 'Asia/Bangkok',
          }).format(new Date(String(value)))
        : '-';
    const methodLabel: Record<string, string> = {
      CASH: 'เงินสด / Cash',
      TRANSFER: 'โอนเงิน / Bank Transfer',
      CARD: 'บัตรเครดิต/เดบิต / Card',
      QR: 'PromptPay QR',
      OTHER: 'อื่น ๆ / Other',
    };
    const payment = receipt.payment ?? {};
    const customerName = receipt.billingParty?.name || '-';
    const customerPhone = receipt.billingParty?.phone || '';
    const customerTaxId = receipt.billingParty?.taxId || '';
    const customerAddress = [
      receipt.billingParty?.address,
      receipt.billingParty?.branchNo
        ? `สาขา ${receipt.billingParty.branchNo}`
        : '',
    ]
      .filter(Boolean)
      .join(' ');
    const vehicle = [
      receipt.vehicleSnapshot?.brand,
      receipt.vehicleSnapshot?.model,
    ]
      .filter(Boolean)
      .join(' ');
    const hasReference = Boolean(payment.reference);
    const hasNote = Boolean(payment.note);
    const printSize: ReceiptPrintSize =
      size === '80mm' || size === '58mm' ? size : 'a4';
    const isThermal = printSize !== 'a4';
    const paperWidth = printSize === '58mm' ? '58mm' : '80mm';
    const receiptClass = isThermal ? 'sheet thermal' : 'sheet';
    const printLabel =
      printSize === '80mm'
        ? 'พิมพ์ใบเสร็จ 80 มม.'
        : printSize === '58mm'
          ? 'พิมพ์ใบเสร็จ 58 มม.'
          : 'พิมพ์ใบเสร็จ A4';

    return `<!doctype html>
<html lang="th">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Receipt ${escapeHtml(receipt.receiptNo)}</title>
    <style>
      :root { color-scheme: light; }
      * { box-sizing: border-box; }
      @page { size: ${isThermal ? `${paperWidth} auto` : 'A4'}; margin: ${isThermal ? '2mm' : '12mm'}; }
      body {
        margin: 0;
        background: ${isThermal ? '#fff' : '#eef3f7'};
        color: #162235;
        font-family: Tahoma, "Noto Sans Thai", "Leelawadee UI", Arial, sans-serif;
        -webkit-font-smoothing: antialiased;
      }
      .toolbar {
        width: ${isThermal ? paperWidth : '186mm'};
        margin: 18px auto 10px;
        display: flex;
        justify-content: flex-end;
      }
      .print-button {
        border: 0;
        border-radius: 10px;
        padding: 10px 16px;
        color: #fff;
        background: #0f766e;
        font: 700 13px/1 Tahoma, sans-serif;
        cursor: pointer;
        box-shadow: 0 6px 14px rgba(15, 118, 110, .22);
      }
      .sheet {
        width: ${isThermal ? paperWidth : '186mm'};
        min-height: ${isThermal ? '0' : '252mm'};
        margin: ${isThermal ? '0 auto' : '0 auto 24px'};
        padding: ${isThermal ? '4mm' : '14mm'};
        background: #fff;
        box-shadow: ${isThermal ? 'none' : '0 14px 40px rgba(15, 23, 42, .14)'};
      }
      .document-header {
        display: flex;
        justify-content: space-between;
        gap: 22px;
        padding-bottom: 8mm;
        border-bottom: 2px solid #0f766e;
      }
      .brand { display: flex; align-items: center; gap: 13px; }
      .brand-mark {
        width: 47px; height: 47px; border-radius: 14px;
        display: grid; place-items: center;
        background: linear-gradient(145deg, #0f766e, #115e59);
        color: #fff; font: 800 18px/1 Arial, sans-serif;
        letter-spacing: -1px;
      }
      .brand-name { color: #0f172a; font-size: 18px; font-weight: 800; letter-spacing: .2px; }
      .brand-subtitle { margin-top: 3px; color: #64748b; font-size: 10px; }
      .document-type { text-align: right; }
      .document-type h1 { margin: 0; color: #0f172a; font-size: 27px; line-height: 1.1; letter-spacing: -.5px; }
      .document-type p { margin: 4px 0 0; color: #64748b; font-size: 11px; }
      .paid-badge {
        display: inline-block; margin-top: 8px; border: 1px solid #99f6e4;
        border-radius: 999px; padding: 4px 9px; background: #f0fdfa;
        color: #0f766e; font-size: 10px; font-weight: 800; letter-spacing: .5px;
      }
      .metadata { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; margin: 8mm 0; }
      .metadata-item { display: flex; justify-content: space-between; gap: 12px; padding: 7px 0; border-bottom: 1px dashed #d7e0e8; font-size: 11px; }
      .metadata-item span { color: #64748b; }
      .metadata-item strong { color: #1e293b; font-family: "Courier New", monospace; font-size: 11px; text-align: right; }
      .info-grid { display: grid; grid-template-columns: 1.2fr .8fr; gap: 14px; margin: 8mm 0; }
      .info-card { min-height: 92px; padding: 14px 15px; border: 1px solid #dce6ec; border-radius: 12px; background: #fbfdfe; }
      .info-card h2 { margin: 0 0 9px; color: #0f766e; font-size: 10px; font-weight: 800; letter-spacing: .7px; text-transform: uppercase; }
      .info-card strong { display: block; color: #172033; font-size: 14px; }
      .info-card p { margin: 4px 0 0; color: #607086; font-size: 10.5px; line-height: 1.5; }
      .payment-table { width: 100%; margin-top: 8mm; border-collapse: separate; border-spacing: 0; overflow: hidden; border: 1px solid #dce6ec; border-radius: 12px; }
      .payment-table thead th { padding: 10px 12px; background: #edf7f6; color: #31545a; font-size: 10px; font-weight: 800; letter-spacing: .35px; text-align: left; }
      .payment-table thead th:last-child, .payment-table td:last-child { text-align: right; }
      .payment-table td { padding: 14px 12px; border-top: 1px solid #e4ebf0; color: #26364a; font-size: 12px; vertical-align: top; }
      .payment-table .method { font-weight: 800; color: #0f766e; }
      .payment-table .amount { color: #087569; font-family: "Courier New", monospace; font-size: 15px; font-weight: 800; white-space: nowrap; }
      .amount-summary { display: flex; justify-content: flex-end; margin-top: 4mm; }
      .amount-box { min-width: 265px; padding: 14px 16px; border-radius: 12px; background: #0f766e; color: #fff; }
      .amount-box .label { display: block; font-size: 10px; font-weight: 700; opacity: .8; }
      .amount-box .amount { display: block; margin-top: 4px; font-family: "Courier New", monospace; font-size: 23px; font-weight: 800; text-align: right; }
      .note { margin-top: 6mm; padding: 11px 13px; border-left: 3px solid #14b8a6; border-radius: 6px; background: #f0fdfa; color: #365f61; font-size: 10.5px; line-height: 1.55; }
      .note strong { color: #0f766e; }
      .signature { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin-top: 22mm; }
      .signature div { padding-top: 8px; border-top: 1px solid #94a3b8; color: #64748b; font-size: 10px; text-align: center; }
      .footer { display: flex; justify-content: space-between; gap: 16px; margin-top: 9mm; padding-top: 5mm; border-top: 1px solid #e2e8f0; color: #94a3b8; font-size: 9px; }
      .thermal .document-header { display: block; padding-bottom: 4mm; text-align: center; }
      .thermal .brand { justify-content: center; gap: 8px; }
      .thermal .brand-mark { width: 34px; height: 34px; border-radius: 10px; font-size: 14px; }
      .thermal .brand-name { font-size: 14px; }
      .thermal .brand-subtitle { font-size: 8px; }
      .thermal .document-type { margin-top: 4mm; text-align: center; }
      .thermal .document-type h1 { font-size: 19px; }
      .thermal .document-type p { font-size: 9px; }
      .thermal .paid-badge { margin-top: 5px; font-size: 8px; }
      .thermal .metadata { grid-template-columns: 1fr; gap: 0; margin: 4mm 0; }
      .thermal .metadata-item { padding: 5px 0; font-size: 9px; }
      .thermal .metadata-item strong { font-size: 9px; }
      .thermal .info-grid { grid-template-columns: 1fr; gap: 7px; margin: 4mm 0; }
      .thermal .info-card { min-height: 0; padding: 9px 10px; border-radius: 8px; }
      .thermal .info-card h2 { margin-bottom: 5px; font-size: 8px; }
      .thermal .info-card strong { font-size: 11px; }
      .thermal .info-card p { font-size: 8.5px; }
      .thermal .payment-table { margin-top: 4mm; border-radius: 8px; }
      .thermal .payment-table thead th { padding: 7px 5px; font-size: 8px; }
      .thermal .payment-table th:nth-child(1), .thermal .payment-table td:nth-child(1) { display: none; }
      .thermal .payment-table td { padding: 9px 5px; font-size: 9px; word-break: break-word; }
      .thermal .payment-table .amount { font-size: 11px; }
      .thermal .amount-summary { margin-top: 3mm; }
      .thermal .amount-box { min-width: 0; width: 100%; padding: 10px; border-radius: 8px; }
      .thermal .amount-box .label { font-size: 8px; }
      .thermal .amount-box .amount { font-size: 17px; }
      .thermal .note { margin-top: 4mm; padding: 8px 9px; font-size: 8.5px; }
      .thermal .signature { display: none; }
      .thermal .footer { display: block; margin-top: 5mm; padding-top: 3mm; font-size: 8px; text-align: center; }
      .thermal .footer span { display: block; margin: 2px 0; }
      @media print {
        body { background: #fff; }
        .toolbar { display: none; }
        .sheet { width: auto; min-height: 0; margin: 0; padding: 0; box-shadow: none; }
      }
      @media (max-width: 760px) {
        .toolbar, .sheet { width: calc(100% - 20px); }
        .sheet { padding: 24px; }
        .document-header, .info-grid, .metadata { grid-template-columns: 1fr; display: grid; }
        .document-type { text-align: left; }
        .amount-summary { justify-content: stretch; }
        .amount-box { width: 100%; }
      }
    </style>
  </head>
  <body>
    <div class="toolbar"><button class="print-button" onclick="window.print()">${printLabel}</button></div>
    <main class="${receiptClass}">
      <header class="document-header">
        <div class="brand">
          <div class="brand-mark">AS</div>
          <div><div class="brand-name">AutoServicePro</div><div class="brand-subtitle">Automotive service &amp; repair management</div></div>
        </div>
        <div class="document-type"><h1>ใบเสร็จรับเงิน</h1><p>RECEIPT</p><span class="paid-badge">PAID / รับชำระแล้ว</span></div>
      </header>

      <section class="metadata">
        <div class="metadata-item"><span>เลขที่ใบเสร็จ</span><strong>${escapeHtml(receipt.receiptNo)}</strong></div>
        <div class="metadata-item"><span>วันที่รับชำระ</span><strong>${escapeHtml(formatDate(receipt.issuedAt))}</strong></div>
        <div class="metadata-item"><span>เลขที่ Invoice</span><strong>${escapeHtml(receipt.invoiceNo)}</strong></div>
        <div class="metadata-item"><span>เลขที่ใบสั่งงาน</span><strong>${escapeHtml(receipt.workOrderNo)}</strong></div>
      </section>

      <section class="info-grid">
        <article class="info-card"><h2>ข้อมูลผู้ชำระเงิน / Bill to</h2><strong>${escapeHtml(customerName)}</strong>${customerPhone ? `<p>โทร. ${escapeHtml(customerPhone)}</p>` : ''}${customerTaxId ? `<p>เลขประจำตัวผู้เสียภาษี ${escapeHtml(customerTaxId)}</p>` : ''}${customerAddress ? `<p>${escapeHtml(customerAddress)}</p>` : ''}</article>
        <article class="info-card"><h2>ข้อมูลรถ / Vehicle</h2><strong>${escapeHtml(receipt.vehicleSnapshot?.licensePlate || '-')} ${escapeHtml(receipt.vehicleSnapshot?.province || '')}</strong><p>${escapeHtml(vehicle || 'ไม่ระบุรุ่นรถ')}</p></article>
      </section>

      <table class="payment-table">
        <thead><tr><th>รายการรับชำระ</th><th>วิธีชำระเงิน</th><th>เลขอ้างอิง</th><th>จำนวนเงิน</th></tr></thead>
        <tbody><tr><td><strong>${escapeHtml(receipt.receiptNo)}</strong><br><span style="color:#64748b;font-size:10px">${escapeHtml(payment.type === 'DEPOSIT' ? 'เงินมัดจำ' : payment.type === 'PROGRESS' ? 'รับชำระระหว่างซ่อม' : 'Payment receipt')}</span></td><td class="method">${escapeHtml(methodLabel[payment.method] || payment.method || '-')}</td><td>${hasReference ? escapeHtml(payment.reference) : '-'}</td><td class="amount">฿ ${currency(payment.amount)}</td></tr></tbody>
      </table>

      <div class="amount-summary"><div class="amount-box"><span class="label">ยอดรับชำระสุทธิ / AMOUNT RECEIVED</span><span class="amount">฿ ${currency(payment.amount)}</span></div></div>
      ${hasNote ? `<div class="note"><strong>หมายเหตุ / Note</strong><br>${escapeHtml(payment.note)}</div>` : ''}
      <div class="note"><strong>เอกสารรับชำระเงิน</strong> ฉบับนี้ออกโดยระบบ AutoServicePro เพื่อยืนยันการรับชำระตามรายละเอียดข้างต้น</div>
      <section class="signature"><div>ผู้รับชำระเงิน / Received by</div><div>ผู้ชำระเงิน / Customer</div></section>
      <footer class="footer"><span>AutoServicePro · Payment receipt</span><span>พิมพ์เมื่อ ${escapeHtml(formatDate(new Date()))}</span></footer>
    </main>
  </body>
</html>`;
  }
}

function isPresent(value: string | undefined): value is string {
  return Boolean(value);
}

/** The fields of a billing candidate that the ready-to-invoice check reads. */
interface IBillingCandidate {
  _id: { toString(): string };
  workOrderNo: string;
  currentQuotationId?: { toString(): string } | null;
  vehicleId?: unknown;
}

function groupBy<T>(items: readonly T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item)) ?? [];
    group.push(item);
    groups.set(key(item), group);
  }
  return groups;
}
