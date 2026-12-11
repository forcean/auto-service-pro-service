import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession, Connection, Types } from 'mongoose';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { VehiclesRepository } from 'src/repository/vehicles/vehicles.repository';
import { VehicleBrandsRepository } from 'src/repository/vehicle-brands/vehicle-brands.repository';
import { VehicleModelsRepository } from 'src/repository/vehicle-models/vehicle-models.repository';
import {
  createVehicleCatalogBrandDto,
  getVehiclesDto,
  getVehiclesWithPaginationDto,
  updateVehicleCatalogBrandDto,
  vehiclesDto,
} from '../dtos/vehicles.dto';
import { AuthUser } from 'src/types/user.type';
import { EUserRole } from 'src/common/dto/roles.enum';

@Injectable()
export class VehiclesService {
  private readonly logger = new Logger(VehiclesService.name);

  constructor(
    @Inject(VehiclesRepository)
    private readonly vehiclesRepository: VehiclesRepository,
    @Inject(VehicleBrandsRepository)
    private readonly vehicleBrandsRepository: VehicleBrandsRepository,
    @Inject(VehicleModelsRepository)
    private readonly vehicleModelsRepository: VehicleModelsRepository,
    @InjectConnection('autoservice')
    private readonly connection: Connection,
  ) {}

  async createVehicle(data: vehiclesDto, user: AuthUser) {
    try {
      if (
        user.role !== EUserRole.Admin &&
        user.role !== EUserRole.SystemOwner
      ) {
        throw new BusinessException(
          '4030',
          'Only system owner or admin can create vehicle',
        );
      }

      const existingVehicle = await this.vehiclesRepository.getVehicles(
        data.brandCode,
        data.modelCode,
        data.generation,
      );

      if (existingVehicle) {
        throw new BusinessException('4091', 'Product already exists');
      }

      const result = await this.vehiclesRepository.createVehicle(data);

      if (!result) {
        throw new BusinessException('4040', 'Failed to create vehicle');
      }
    } catch (error) {
      this.logger.error(
        `Error creating product vehicles: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }
  }

  async getVehicleCatalog() {
    const [brands, models, vehicles] = await Promise.all([
      this.vehicleBrandsRepository.getVehicleBrands(),
      this.vehicleModelsRepository.getVehicleModels(),
      this.vehiclesRepository.getAllVehicles(),
    ]);

    const vehicleKey = (
      brandCode: string,
      modelCode: string,
      generation: string,
    ) => JSON.stringify([brandCode, modelCode, generation]);
    const vehiclesByKey = new Map<string, (typeof vehicles)[number]>();
    for (const vehicle of vehicles) {
      vehiclesByKey.set(
        vehicleKey(vehicle.brandCode, vehicle.modelCode, vehicle.generation),
        vehicle,
      );
    }

    const modelsByBrand = new Map<string, typeof models>();
    for (const model of models) {
      const brandModels = modelsByBrand.get(model.brandCode) ?? [];
      brandModels.push(model);
      modelsByBrand.set(model.brandCode, brandModels);
    }

    return {
      brands: brands.map((brand) => ({
        id: brand._id.toString(),
        brand: brand.brand,
        brandCode: brand.brandCode,
        isActive: brand.isActive,
        models: (modelsByBrand.get(brand.brandCode) ?? []).map((model) => ({
          id: model._id.toString(),
          brandCode: model.brandCode,
          model: model.model,
          modelCode: model.modelCode,
          generation: model.generation,
          isActive: model.isActive,
          vehicle:
            vehiclesByKey.get(
              vehicleKey(model.brandCode, model.modelCode, model.generation),
            ) ?? null,
        })),
      })),
    };
  }

  async createVehicleCatalogBrand(
    dto: createVehicleCatalogBrandDto,
    user: AuthUser,
  ) {
    this.ensureVehicleCatalogAccess(user);

    const brand = dto.brand.trim();
    const brandCode = dto.brandCode.trim().toUpperCase();
    if (!brand) {
      throw new BusinessException('4000', 'brand cannot be empty');
    }
    const existingByCode =
      await this.vehicleBrandsRepository.getVehicleBrandByCode(brandCode);
    const existingByName =
      await this.vehicleBrandsRepository.getVehicleBrandByName(brand);
    if (existingByCode || existingByName) {
      throw new BusinessException(
        '4091',
        'Vehicle brand or code already exists',
      );
    }

    const created = await this.vehicleBrandsRepository.createVehicleBrand({
      brand,
      brandCode,
    });
    return { id: created._id.toString() };
  }

  async updateVehicleCatalogBrand(
    brandCode: string,
    dto: updateVehicleCatalogBrandDto,
    user: AuthUser,
  ) {
    this.ensureVehicleCatalogAccess(user);

    const currentBrand =
      await this.vehicleBrandsRepository.getVehicleBrandByCode(brandCode);
    if (!currentBrand) {
      throw new BusinessException('4041', 'Vehicle brand not found');
    }

    const brand = dto.brand.trim();
    if (!brand) {
      throw new BusinessException('4000', 'brand cannot be empty');
    }
    const duplicateName =
      await this.vehicleBrandsRepository.getVehicleBrandByName(brand);
    if (duplicateName && duplicateName.brandCode !== currentBrand.brandCode) {
      throw new BusinessException('4091', 'Vehicle brand name already exists');
    }

    const session = await this.connection.startSession();
    try {
      session.startTransaction();
      const updated =
        await this.vehicleBrandsRepository.updateVehicleBrandByCode(
          currentBrand.brandCode,
          brand,
          session,
        );
      if (!updated) {
        throw new BusinessException('4041', 'Vehicle brand not found');
      }
      await this.vehiclesRepository.updateVehicleBrandName(
        currentBrand.brandCode,
        brand,
        session,
      );
      await session.commitTransaction();
      return { id: updated._id.toString() };
    } catch (error) {
      if (session.inTransaction()) {
        await session.abortTransaction();
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async createVehicleCatalogModel(data: vehiclesDto, user: AuthUser) {
    this.ensureVehicleCatalogAccess(user);

    const brandCode = data.brandCode.trim().toUpperCase();
    const brand =
      await this.vehicleBrandsRepository.getVehicleBrandByCode(brandCode);
    if (!brand || !brand.isActive) {
      throw new BusinessException('4041', 'Active vehicle brand not found');
    }
    if (data.yearFrom > data.yearTo) {
      throw new BusinessException(
        '4000',
        'yearFrom cannot be greater than yearTo',
      );
    }
    if (!Array.isArray(data.engines) || data.engines.length === 0) {
      throw new BusinessException(
        '4000',
        'At least one engine specification is required',
      );
    }

    const normalized = {
      ...data,
      brand: brand.brand,
      brandCode,
      model: data.model.trim(),
      modelCode: data.modelCode.trim().toUpperCase(),
      generation: data.generation.trim(),
      platform: data.platform.trim(),
      engines: data.engines.map((engine) => ({
        code: engine.code.trim(),
        fuel: engine.fuel.trim(),
      })),
      remark: data.remark?.trim(),
    };
    if (
      !normalized.model ||
      !normalized.modelCode ||
      !normalized.generation ||
      !normalized.platform ||
      normalized.engines.some((engine) => !engine.code || !engine.fuel)
    ) {
      throw new BusinessException(
        '4000',
        'Vehicle model and engine fields cannot be empty',
      );
    }

    const session: ClientSession = await this.connection.startSession();
    try {
      session.startTransaction();

      const existingModel = await this.vehicleModelsRepository.getVehicleModel(
        brandCode,
        normalized.modelCode,
        normalized.generation,
        session,
      );
      const existingVehicle = await this.vehiclesRepository.getVehicles(
        brandCode,
        normalized.modelCode,
        normalized.generation,
        undefined,
        session,
      );
      if (existingModel || existingVehicle) {
        throw new BusinessException(
          '4091',
          'Vehicle model and generation already exist',
        );
      }

      const createdModel =
        await this.vehicleModelsRepository.createVehicleModel(
          {
            brandCode,
            model: normalized.model,
            modelCode: normalized.modelCode,
            generation: normalized.generation,
          },
          session,
        );
      const createdVehicle = await this.vehiclesRepository.createVehicle(
        normalized,
        session,
      );

      await session.commitTransaction();
      return {
        modelId: createdModel._id.toString(),
        vehicleId: createdVehicle._id.toString(),
      };
    } catch (error) {
      if (session.inTransaction()) {
        await session.abortTransaction();
      }
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: unknown }).code === 11000
      ) {
        throw new BusinessException(
          '4091',
          'Vehicle model and generation already exist',
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async updateVehicleCatalogModel(
    modelId: string,
    data: vehiclesDto,
    user: AuthUser,
  ) {
    this.ensureVehicleCatalogAccess(user);
    if (!Types.ObjectId.isValid(modelId)) {
      throw new BusinessException('4000', 'Invalid vehicle model id');
    }

    const brandCode = data.brandCode.trim().toUpperCase();
    const brand =
      await this.vehicleBrandsRepository.getVehicleBrandByCode(brandCode);
    if (!brand || !brand.isActive) {
      throw new BusinessException('4041', 'Active vehicle brand not found');
    }
    if (data.yearFrom > data.yearTo) {
      throw new BusinessException(
        '4000',
        'yearFrom cannot be greater than yearTo',
      );
    }
    if (!Array.isArray(data.engines) || data.engines.length === 0) {
      throw new BusinessException(
        '4000',
        'At least one engine specification is required',
      );
    }

    const normalized = {
      brand: brand.brand,
      brandCode,
      model: data.model.trim(),
      modelCode: data.modelCode.trim().toUpperCase(),
      generation: data.generation.trim(),
      platform: data.platform.trim(),
      yearFrom: data.yearFrom,
      yearTo: data.yearTo,
      engines: data.engines.map((engine) => ({
        code: engine.code.trim(),
        fuel: engine.fuel.trim(),
      })),
      remark: data.remark?.trim(),
    };
    if (
      !normalized.model ||
      !normalized.modelCode ||
      !normalized.generation ||
      !normalized.platform ||
      normalized.engines.some((engine) => !engine.code || !engine.fuel)
    ) {
      throw new BusinessException(
        '4000',
        'Vehicle model and engine fields cannot be empty',
      );
    }

    const session: ClientSession = await this.connection.startSession();
    try {
      session.startTransaction();
      const currentModel =
        await this.vehicleModelsRepository.getVehicleModelById(
          modelId,
          session,
        );
      if (!currentModel) {
        throw new BusinessException('4041', 'Vehicle model not found');
      }

      const currentVehicle = await this.vehiclesRepository.getVehicles(
        currentModel.brandCode,
        currentModel.modelCode,
        currentModel.generation,
        undefined,
        session,
      );
      if (!currentVehicle) {
        throw new BusinessException('4042', 'Vehicle specification not found');
      }

      const targetModel = await this.vehicleModelsRepository.getVehicleModel(
        normalized.brandCode,
        normalized.modelCode,
        normalized.generation,
        session,
      );
      if (
        targetModel &&
        targetModel._id.toString() !== currentModel._id.toString()
      ) {
        throw new BusinessException(
          '4091',
          'Vehicle model and generation already exist',
        );
      }

      const targetVehicle = await this.vehiclesRepository.getVehicles(
        normalized.brandCode,
        normalized.modelCode,
        normalized.generation,
        undefined,
        session,
      );
      if (
        targetVehicle &&
        targetVehicle._id.toString() !== currentVehicle._id.toString()
      ) {
        throw new BusinessException(
          '4091',
          'Vehicle specification already exists',
        );
      }

      const updatedModel =
        await this.vehicleModelsRepository.updateVehicleModelById(
          modelId,
          {
            brandCode: normalized.brandCode,
            model: normalized.model,
            modelCode: normalized.modelCode,
            generation: normalized.generation,
          },
          session,
        );
      const updatedVehicles =
        await this.vehiclesRepository.updateVehiclesByCatalogKey(
          {
            brandCode: currentModel.brandCode,
            modelCode: currentModel.modelCode,
            generation: currentModel.generation,
          },
          normalized,
          session,
        );
      if (!updatedModel || updatedVehicles.matchedCount === 0) {
        throw new BusinessException('5001', 'Update vehicle catalog failed');
      }

      await session.commitTransaction();
      return {
        modelId: updatedModel._id.toString(),
        vehicleCount: updatedVehicles.matchedCount,
      };
    } catch (error) {
      if (session.inTransaction()) {
        await session.abortTransaction();
      }
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: unknown }).code === 11000
      ) {
        throw new BusinessException(
          '4091',
          'Vehicle model and generation already exist',
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  private ensureVehicleCatalogAccess(user: AuthUser) {
    if (user.role !== EUserRole.Admin && user.role !== EUserRole.SystemOwner) {
      throw new BusinessException(
        '4030',
        'Only system owner or admin can manage vehicle catalog',
      );
    }
  }

  async getVehicleDetail(query: getVehiclesDto) {
    try {
      const { brandCode, modelCode, generation, isActive } = query;
      if (brandCode === 'brands') {
        const result =
          await this.vehicleBrandsRepository.getVehicleBrands(isActive);
        if (!result) {
          throw new BusinessException('4042', 'No vehicle brands found');
        }

        return result;
      } else if (brandCode && !modelCode && !generation) {
        const result = await this.vehicleModelsRepository.getModelsByBrand(
          brandCode,
          isActive,
        );
        if (!result) {
          throw new BusinessException('4042', 'No vehicle models found');
        }

        return result;
      } else if (brandCode && modelCode && generation) {
        const result = await this.vehiclesRepository.getVehicles(
          brandCode,
          modelCode,
          generation,
          isActive,
        );
        if (!result) {
          throw new BusinessException('4042', 'No vehicles found');
        }

        return result;
      }
    } catch (error) {
      this.logger.error(
        `Error getting product vehicles: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      throw error;
    }
  }
}
