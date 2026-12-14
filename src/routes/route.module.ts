import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { MenuModule } from './menus/menus.module';
import { UserManageModule } from './user-management/user-manage.module';
import { ProductsModule } from './products/products.module';
import { StockManagementService } from './stock-management/services/stock-management.service';
import { StockManagementController } from './stock-management/stock-management.controller';
import { StockManagementModule } from './stock-management/stock-management.module';
import { VehiclesModule } from './vehicles-management/vehicles.module';
import { WorkOrderModule } from './work-order/work-order.module';
import { QuotationModule } from './quotation/quotation.module';
import { TaskModule } from './task/task.module';
import { PartIssueModule } from './part-issue/part-issue.module';
import { BillingModule } from './billing/billing.module';
import { QuotationPresetModule } from './quotation-preset/quotation-preset.module';
import { AppointmentModule } from './appointment/appointment.module';
import { WarrantyClaimModule } from './warranty-claim/warranty-claim.module';
import { OperationsModule } from './operations/operations.module';
import { CustomerCrmModule } from './customer-crm/customer-crm.module';
import { CustomerModule } from './customer/customer.module';
import { PurchaseOrderModule } from './purchase-order/purchase-order.module';
import { AccountingModule } from './accounting/accounting.module';
import { PlatformAdminModule } from './platform-admin/platform-admin.module';

@Module({
  imports: [
    AuthModule,
    MenuModule,
    UserManageModule,
    ProductsModule,
    StockManagementModule,
    VehiclesModule,
    WorkOrderModule,
    QuotationModule,
    QuotationPresetModule,
    AppointmentModule,
    WarrantyClaimModule,
    OperationsModule,
    CustomerCrmModule,
    CustomerModule,
    TaskModule,
    PartIssueModule,
    BillingModule,
    PurchaseOrderModule,
    AccountingModule,
    PlatformAdminModule,
  ],
  providers: [],
  controllers: [],
})
export class RouteModule {}
