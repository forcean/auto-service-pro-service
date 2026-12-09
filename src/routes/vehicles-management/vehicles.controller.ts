import { AuditRead } from 'src/common/audit/audit-read.decorator';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { VehiclesService as VehiclesService } from './services/vehicles.service';
import { PermissionsGuard } from 'src/common/permission/permission.guard';
import { Permissions } from 'src/common/permission/permission.decorator';
import { ResponseInterceptor } from 'src/common/response/response.interceptor';
import {
  ResponseMessage,
  ResponseResultCode,
} from 'src/common/response/response.decorator';
import type { Request } from 'express';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { sanitizeCustomerDataForRole } from 'src/common/privacy/customer-data.util';
import {
  customerVehicleDto,
  createVehicleDocumentDto,
  createVehicleCatalogBrandDto,
  updateVehicleCatalogBrandDto,
  getVehiclesDto,
  getVehiclesWithPaginationDto,
  updateCustomerVehicleDto,
  vehiclesDto,
} from './dtos/vehicles.dto';
import { CustomersVehicleService } from './services/customers-vehicle.service';
import { ParseSortPipe } from 'src/common/pipes/parse-sort.pipe';
import { PaginationQuery } from 'src/common/dto/pagination.dto';
import type { SortCriterial } from 'src/common/pipes/parse-sort.pipe';
@Controller('vehicles')
export class VehiclesController {
  constructor(
    private readonly vehiclesService: VehiclesService,
    private readonly customersVehicleService: CustomersVehicleService,
  ) {}

  @Get('catalog')
  @UseGuards(PermissionsGuard)
  @Permissions()
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get vehicle catalog successful')
  async getVehicleCatalog(@Req() { authUser }: Request) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    return this.vehiclesService.getVehicleCatalog();
  }

  @Post('catalog/brands')
  @UseGuards(PermissionsGuard)
  @Permissions('create-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Create vehicle brand successful')
  async createVehicleCatalogBrand(
    @Body() dto: createVehicleCatalogBrandDto,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    return this.vehiclesService.createVehicleCatalogBrand(dto, authUser);
  }

  @Patch('catalog/brands/:brandCode')
  @UseGuards(PermissionsGuard)
  @Permissions('create-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Update vehicle brand successful')
  async updateVehicleCatalogBrand(
    @Param('brandCode') brandCode: string,
    @Body() dto: updateVehicleCatalogBrandDto,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    return this.vehiclesService.updateVehicleCatalogBrand(
      brandCode,
      dto,
      authUser,
    );
  }

  @Post('catalog/models')
  @UseGuards(PermissionsGuard)
  @Permissions('create-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Create vehicle model and specifications successful')
  async createVehicleCatalogModel(
    @Body() dto: vehiclesDto,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    return this.vehiclesService.createVehicleCatalogModel(dto, authUser);
  }

  @Patch('catalog/models/:modelId')
  @UseGuards(PermissionsGuard)
  @Permissions('create-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Update vehicle model and specifications successful')
  async updateVehicleCatalogModel(
    @Param('modelId') modelId: string,
    @Body() dto: vehiclesDto,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    return this.vehiclesService.updateVehicleCatalogModel(
      modelId,
      dto,
      authUser,
    );
  }

  @Post()
  @UseGuards(PermissionsGuard)
  @Permissions('create-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Create vehicle successful')
  async createVehicle(@Body() data: vehiclesDto, @Req() { authUser }: Request) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    await this.vehiclesService.createVehicle(data, authUser);
  }

  @Get('/details')
  @UseGuards(PermissionsGuard)
  @Permissions('view:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get vehicle detail successful')
  async getVehicleDetail(
    @Query() query: getVehiclesDto,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    const result = await this.vehiclesService.getVehicleDetail(query);
    return this.sanitizeMechanicCustomerData(result, authUser.role);
  }

  @Post('customer')
  @UseGuards(PermissionsGuard)
  @Permissions('create:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Created customer vehicles successful')
  async createCustomerVehicle(
    @Body() dto: customerVehicleDto,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    await this.customersVehicleService.createCustomersVehicle(dto, authUser);
  }

  @Get('customer/:province/:licensePlate/detail')
  @AuditRead()
  @UseGuards(PermissionsGuard)
  @Permissions('view:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get customer vehicle successful')
  async getCustomerVehicles(
    @Param('licensePlate') licensePlate: string,
    @Param('province') province: string,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    const result =
      await this.customersVehicleService.getCustomerVehicleByLicensePlate(
        licensePlate,
        province,
      );
    return this.sanitizeMechanicCustomerData(result, authUser.role);
  }

  @Get('customer/:province/:licensePlate/overview')
  @UseGuards(PermissionsGuard)
  @Permissions('view:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get customer vehicle overview successful')
  async getCustomerVehicleOverview(
    @Param('licensePlate') licensePlate: string,
    @Param('province') province: string,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    const result = await this.customersVehicleService.getVehicleOverview(
      licensePlate,
      province,
    );
    return this.sanitizeMechanicCustomerData(result, authUser.role);
  }

  @Get('customer/:province/:licensePlate/services')
  @UseGuards(PermissionsGuard)
  @Permissions('view:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get customer vehicle service history successful')
  async getCustomerVehicleServices(
    @Param('licensePlate') licensePlate: string,
    @Param('province') province: string,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    const result = await this.customersVehicleService.getVehicleServiceHistory(
      licensePlate,
      province,
    );
    return this.sanitizeMechanicCustomerData(result, authUser.role);
  }

  @Get('customer/:province/:licensePlate/work-orders')
  @UseGuards(PermissionsGuard)
  @Permissions('view:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get customer vehicle work orders successful')
  async getCustomerVehicleWorkOrders(
    @Param('licensePlate') licensePlate: string,
    @Param('province') province: string,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    const result = await this.customersVehicleService.getVehicleWorkOrders(
      licensePlate,
      province,
    );
    return this.sanitizeMechanicCustomerData(result, authUser.role);
  }

  @Get('customer/:province/:licensePlate/documents')
  @AuditRead()
  @UseGuards(PermissionsGuard)
  @Permissions('view:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get customer vehicle documents successful')
  async getCustomerVehicleDocuments(
    @Param('licensePlate') licensePlate: string,
    @Param('province') province: string,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    const result = await this.customersVehicleService.getVehicleDocuments(
      licensePlate,
      province,
      authUser,
    );
    return this.sanitizeMechanicCustomerData(result, authUser.role);
  }

  @Post('customer/:province/:licensePlate/documents')
  @UseGuards(PermissionsGuard)
  @Permissions('update:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2001')
  @ResponseMessage('Upload customer vehicle document successful')
  async createCustomerVehicleDocument(
    @Body() dto: createVehicleDocumentDto,
    @Param('licensePlate') licensePlate: string,
    @Param('province') province: string,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    return this.customersVehicleService.createVehicleDocument(
      licensePlate,
      province,
      dto,
      authUser,
    );
  }

  @Get('customer/:province/:licensePlate/documents/:documentId/content')
  @AuditRead()
  @UseGuards(PermissionsGuard)
  @Permissions('view:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get customer vehicle document content successful')
  async getCustomerVehicleDocumentContent(
    @Param('licensePlate') licensePlate: string,
    @Param('province') province: string,
    @Param('documentId') documentId: string,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    const result = await this.customersVehicleService.getVehicleDocumentContent(
      licensePlate,
      province,
      documentId,
      authUser,
    );
    return this.sanitizeMechanicCustomerData(result, authUser.role);
  }

  @Post('customer/:province/:licensePlate/documents/:documentId/delete')
  @UseGuards(PermissionsGuard)
  @Permissions('update:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Delete customer vehicle document successful')
  async deleteCustomerVehicleDocument(
    @Param('licensePlate') licensePlate: string,
    @Param('province') province: string,
    @Param('documentId') documentId: string,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    return this.customersVehicleService.deleteVehicleDocument(
      licensePlate,
      province,
      documentId,
      authUser,
    );
  }

  @Patch('customer/:province/:licensePlate')
  @UseGuards(PermissionsGuard)
  @Permissions('update:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Updated customer vehicle successful')
  async updateCustomerVehicle(
    @Body() dto: updateCustomerVehicleDto,
    @Param('licensePlate') licensePlate: string,
    @Param('province') province: string,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    const result =
      await this.customersVehicleService.updateCustomerVehicleByLicensePlate(
        authUser,
        dto,
        licensePlate,
        province,
      );
    return this.sanitizeMechanicCustomerData(result, authUser.role);
  }

  @Post('customer/:province/:licensePlate')
  @UseGuards(PermissionsGuard)
  @Permissions('delete:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Deleted customer vehicle successful')
  async deleteCustomerVehicle(
    @Param('licensePlate') licensePlate: string,
    @Param('province') province: string,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    return await this.customersVehicleService.deleteCustomerVehicleByLicensePlate(
      authUser,
      licensePlate,
      province,
    );
  }

  @Get('customer')
  @UseGuards(PermissionsGuard)
  @Permissions('view:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Created customer vehicles successful')
  async getVehiclesWithPagination(
    @Query() query: getVehiclesWithPaginationDto,
    @Query('sort', ParseSortPipe) sortBy: SortCriterial,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    const result = await this.customersVehicleService.getVehiclesWithPagination(
      query,
      sortBy,
      authUser.role,
    );
    return this.sanitizeMechanicCustomerData(result, authUser.role);
  }

  @Get('customer/dashboard')
  @UseGuards(PermissionsGuard)
  @Permissions('view:customer-vehicle')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get customer vehicle dashboard successful')
  async getCustomerVehicleDashboard(@Req() { authUser }: Request) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    return this.customersVehicleService.getVehicleDashboardSummary();
  }

  /**
   * Mechanics can see customer names needed to identify the vehicle, while
   * direct contact and billing identifiers remain private in these responses.
   * Keep this boundary at the controller so internal lookups retain the
   * complete vehicle record for authorization and history joins.
   */
  private sanitizeMechanicCustomerData<T>(value: T, role: string): T {
    return sanitizeCustomerDataForRole(value, role);
  }
}
