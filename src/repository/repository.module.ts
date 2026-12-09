import { Module, Provider } from '@nestjs/common';
import { UsersEntity, UsersSchema } from './users/users.schema';
import { UsersRepository } from './users/users.repository';
import {
  ModelDefinition,
  MongooseModule,
  getModelToken,
} from '@nestjs/mongoose';
import { TokenRepository } from './token/token.repository';
import { TokenEntity, TokenSchema } from './token/token.schema';
import { PoliciesEntity, PoliciesSchema } from './permissions/policies.schema';
import { PoliciesRepository } from './permissions/policies.repository';
import { MenuEntity, MenuSchema } from './menus/menus.schema';
import { MenuRepository } from './menus/menus.repository';
import { ProductsEntity, ProductsSchema } from './products/products.schema';
import { ProductsRepository } from './products/products.repository';
import {
  ProductBrandsEntity,
  ProductBrandsSchema,
} from './product-brands/product-brands.schema';
import { ProductBrandsRepository } from './product-brands/product-brands.repository';
import {
  ProductCategoriesEntity,
  ProductCategoriesSchema,
} from './product-category/product-category.schema';
import { ProductCategoriesRepository } from './product-category/product-category.repository';
import { VehiclesEntity, VehiclesSchema } from './vehicles/vehicles.schema';
import { VehiclesRepository } from './vehicles/vehicles.repository';
import {
  SkuCountersEntity,
  SkuCountersSchema,
} from './sku-counters/sku-counters.schema';
import { SkuCountersRepository } from './sku-counters/sku-counters.repository';
import {
  VehicleBrandsEntity,
  VehicleBrandsSchema,
} from './vehicle-brands/vehicle-brands.schema';
import { VehicleBrandsRepository } from './vehicle-brands/vehicle-brands.repository';
import {
  VehicleModelsEntity,
  VehicleModelsSchema,
} from './vehicle-models/vehicle-models.schema';
import { VehicleModelsRepository } from './vehicle-models/vehicle-models.repository';
import { CustomersVehicleRepository } from './customers-vehicle/customers-vehicle.repository';
import {
  CustomersVehicleEntity,
  CustomersVehicleSchema,
} from './customers-vehicle/customers-vehicle.schema';
import { StockEntity, StockSchema } from './stock/stock.schema';
import {
  StockMovementEntity,
  StockMovementSchema,
} from './stock-movement/stock-movement.schema';
import { StockMovementRepository } from './stock-movement/stock-movement.repository';
import { StocksRepository } from './stock/stock.repository';
import {
  WorkOrderEntity,
  WorkOrderSchema,
} from './work-order/work-order.schema';
import { WorkOrderRepository } from './work-order/work-order.repository';
import { CounterRepository } from './counters/counter.repository';
import { CounterEntity, CounterSchema } from './counters/counter.schema';
import { QuotationRepository } from './quotation/quotation.repository';
import { QuotationEntity, QuotationSchema } from './quotation/quotation.schema';
import { WorkOrderTaskRepository } from './work-order-task/work-order-task.repository';
import {
  WorkOrderTaskEntity,
  WorkOrderTaskSchema,
} from './work-order-task/work-order-task.schema';
import {
  PartIssueEntity,
  PartIssueSchema,
} from './part-issue/part-issue.schema';
import { PartIssueRepository } from './part-issue/part-issue.repository';
import { InvoiceEntity, InvoiceSchema } from './invoice/invoice.schema';
import { InvoiceRepository } from './invoice/invoice.repository';
import {
  BillingApprovalEntity,
  BillingApprovalSchema,
} from './billing-approval/billing-approval.schema';
import { BillingApprovalRepository } from './billing-approval/billing-approval.repository';
import {
  ServiceHistoryEntity,
  ServiceHistorySchema,
} from './service-history/service-history.schema';
import { ServiceHistoryRepository } from './service-history/service-history.repository';
import {
  WorkOrderPaymentEntity,
  WorkOrderPaymentSchema,
} from './work-order-payment/work-order-payment.schema';
import { WorkOrderPaymentRepository } from './work-order-payment/work-order-payment.repository';
import {
  QuotationPresetEntity,
  QuotationPresetSchema,
} from './quotation-preset/quotation-preset.schema';
import { QuotationPresetRepository } from './quotation-preset/quotation-preset.repository';
import {
  AppointmentEntity,
  AppointmentSchema,
} from './appointment/appointment.schema';
import { AppointmentRepository } from './appointment/appointment.repository';
import {
  WarrantyClaimEntity,
  WarrantyClaimSchema,
} from './warranty-claim/warranty-claim.schema';
import { WarrantyClaimRepository } from './warranty-claim/warranty-claim.repository';
import {
  DailyClosingEntity,
  DailyClosingSchema,
} from './daily-closing/daily-closing.schema';
import { DailyClosingRepository } from './daily-closing/daily-closing.repository';
import { OperationsRepository } from './operations/operations.repository';
import {
  VehicleDocumentEntity,
  VehicleDocumentSchema,
} from './vehicle-document/vehicle-document.schema';
import { VehicleDocumentRepository } from './vehicle-document/vehicle-document.repository';
import { CustomerCrmRepository } from './customer-crm/customer-crm.repository';
import { CustomerEntity, CustomerSchema } from './customer/customer.schema';
import { CustomerRepository } from './customer/customer.repository';
import {
  CustomerCreditEntity,
  CustomerCreditSchema,
} from './customer-credit/customer-credit.schema';
import { CustomerCreditRepository } from './customer-credit/customer-credit.repository';
import { SupplierEntity, SupplierSchema } from './supplier/supplier.schema';
import { SupplierRepository } from './supplier/supplier.repository';
import {
  PurchaseOrderEntity,
  PurchaseOrderSchema,
} from './purchase-order/purchase-order.schema';
import { PurchaseOrderRepository } from './purchase-order/purchase-order.repository';
import {
  AccountEntity,
  AccountSchema,
  AccountingPeriodEntity,
  AccountingPeriodSchema,
  JournalEntryEntity,
  JournalEntrySchema,
  AccountingSettingsEntity,
  AccountingSettingsSchema,
  TaxInvoiceProfileEntity,
  TaxInvoiceProfileSchema,
  ExpenseVoucherEntity,
  ExpenseVoucherSchema,
} from './accounting/accounting.schema';
import { AccountingRepository } from './accounting/accounting.repository';
import {
  StockCountEntity,
  StockCountSchema,
} from './stock-count/stock-count.schema';
import { StockCountRepository } from './stock-count/stock-count.repository';
import { AuditLogEntity, AuditLogSchema } from './audit-log/audit-log.schema';
import { AuditLogRepository } from './audit-log/audit-log.repository';

// const reposytories = [UsersRepository];
// const entities = [
//   { entity: UsersEntity, schema: UsersSchema, connection: "autoservice" }
// ];

// const models: ModelDefinition[] = entities.map((entity) => ({
//   name: entity.entity.name,
//   schema: entity.schema,
//   connection: entity.connection,
// }));

// const modelProviders: Provider[] = models.map((model) => ({
//   provide: model.name,
//   inject: [getModelToken(model.name, "autoservice")],
//   useFactory: (modelInstance) => modelInstance,
// }));

@Module({
  imports: [
    MongooseModule.forFeature(
      [
        { name: UsersEntity.name, schema: UsersSchema },
        { name: TokenEntity.name, schema: TokenSchema },
        { name: PoliciesEntity.name, schema: PoliciesSchema },
        { name: MenuEntity.name, schema: MenuSchema },
        { name: ProductsEntity.name, schema: ProductsSchema },
        { name: ProductBrandsEntity.name, schema: ProductBrandsSchema },
        { name: ProductCategoriesEntity.name, schema: ProductCategoriesSchema },
        { name: VehiclesEntity.name, schema: VehiclesSchema },
        { name: SkuCountersEntity.name, schema: SkuCountersSchema },
        { name: VehicleBrandsEntity.name, schema: VehicleBrandsSchema },
        { name: VehicleModelsEntity.name, schema: VehicleModelsSchema },
        {
          name: CustomersVehicleEntity.name,
          schema: CustomersVehicleSchema,
        },
        { name: StockEntity.name, schema: StockSchema },
        { name: StockCountEntity.name, schema: StockCountSchema },
        { name: AuditLogEntity.name, schema: AuditLogSchema },
        { name: StockMovementEntity.name, schema: StockMovementSchema },
        { name: CustomersVehicleEntity.name, schema: CustomersVehicleSchema },
        { name: WorkOrderEntity.name, schema: WorkOrderSchema },
        { name: CounterEntity.name, schema: CounterSchema },
        { name: QuotationEntity.name, schema: QuotationSchema },
        { name: QuotationPresetEntity.name, schema: QuotationPresetSchema },
        { name: WorkOrderTaskEntity.name, schema: WorkOrderTaskSchema },
        { name: PartIssueEntity.name, schema: PartIssueSchema },
        { name: InvoiceEntity.name, schema: InvoiceSchema },
        { name: BillingApprovalEntity.name, schema: BillingApprovalSchema },
        { name: ServiceHistoryEntity.name, schema: ServiceHistorySchema },
        { name: WorkOrderPaymentEntity.name, schema: WorkOrderPaymentSchema },
        { name: AppointmentEntity.name, schema: AppointmentSchema },
        { name: WarrantyClaimEntity.name, schema: WarrantyClaimSchema },
        { name: DailyClosingEntity.name, schema: DailyClosingSchema },
        { name: VehicleDocumentEntity.name, schema: VehicleDocumentSchema },
        { name: CustomerEntity.name, schema: CustomerSchema },
        { name: CustomerCreditEntity.name, schema: CustomerCreditSchema },
        { name: SupplierEntity.name, schema: SupplierSchema },
        { name: PurchaseOrderEntity.name, schema: PurchaseOrderSchema },
        { name: AccountEntity.name, schema: AccountSchema },
        { name: JournalEntryEntity.name, schema: JournalEntrySchema },
        { name: AccountingPeriodEntity.name, schema: AccountingPeriodSchema },
        {
          name: AccountingSettingsEntity.name,
          schema: AccountingSettingsSchema,
        },
        { name: TaxInvoiceProfileEntity.name, schema: TaxInvoiceProfileSchema },
        { name: ExpenseVoucherEntity.name, schema: ExpenseVoucherSchema },
      ],
      'autoservice',
    ),
  ],
  providers: [
    UsersRepository,
    TokenRepository,
    PoliciesRepository,
    MenuRepository,
    ProductsRepository,
    ProductBrandsRepository,
    ProductCategoriesRepository,
    VehiclesRepository,
    SkuCountersRepository,
    VehicleBrandsRepository,
    VehicleModelsRepository,
    CustomersVehicleRepository,
    StocksRepository,
    StockCountRepository,
    AuditLogRepository,
    StockMovementRepository,
    CustomersVehicleRepository,
    WorkOrderRepository,
    CounterRepository,
    QuotationRepository,
    QuotationPresetRepository,
    WorkOrderTaskRepository,
    PartIssueRepository,
    InvoiceRepository,
    BillingApprovalRepository,
    ServiceHistoryRepository,
    WorkOrderPaymentRepository,
    AppointmentRepository,
    WarrantyClaimRepository,
    DailyClosingRepository,
    OperationsRepository,
    VehicleDocumentRepository,
    CustomerCrmRepository,
    CustomerRepository,
    CustomerCreditRepository,
    SupplierRepository,
    PurchaseOrderRepository,
    AccountingRepository,
  ],
  exports: [
    UsersRepository,
    TokenRepository,
    PoliciesRepository,
    MenuRepository,
    ProductsRepository,
    ProductBrandsRepository,
    ProductCategoriesRepository,
    VehiclesRepository,
    SkuCountersRepository,
    VehicleBrandsRepository,
    VehicleModelsRepository,
    CustomersVehicleRepository,
    StocksRepository,
    StockCountRepository,
    AuditLogRepository,
    StockMovementRepository,
    CustomersVehicleRepository,
    WorkOrderRepository,
    CounterRepository,
    QuotationRepository,
    QuotationPresetRepository,
    WorkOrderTaskRepository,
    PartIssueRepository,
    InvoiceRepository,
    BillingApprovalRepository,
    ServiceHistoryRepository,
    WorkOrderPaymentRepository,
    AppointmentRepository,
    WarrantyClaimRepository,
    DailyClosingRepository,
    OperationsRepository,
    VehicleDocumentRepository,
    CustomerCrmRepository,
    CustomerRepository,
    CustomerCreditRepository,
    SupplierRepository,
    PurchaseOrderRepository,
    AccountingRepository,
  ],
})
export class RepositoryModule {}
