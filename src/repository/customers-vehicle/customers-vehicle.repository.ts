import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  CustomersVehicleEntity,
  OWNER_SNAPSHOT_FIELDS,
  VehicleOwnerSnapshot,
  VehicleOwnershipRecord,
} from './customers-vehicle.schema';
import { ClientSession, FilterQuery, Model, Types } from 'mongoose';
import {
  customerVehicleDto,
  getVehiclesWithPaginationDto,
  updateCustomerVehicleDto,
} from 'src/routes/vehicles-management/dtos/vehicles.dto';
import { ICustomerVehicleRecord } from 'src/routes/vehicles-management/interfaces/vehicles-record.interface';
import { SortCriterial } from 'src/common/pipes/parse-sort.pipe';

/** Vehicles that have not been deleted; legacy rows lack the field. */
export const ACTIVE_VEHICLE_FILTER = { isDeleted: { $ne: true } } as const;

/**
 * The stored form of a plate key (F-039): surrounding spaces removed and the
 * province upper-cased, so lookups and the unique index agree.
 */
export function normalizePlateKey(
  licensePlate: string,
  province: string,
): { licensePlate: string; province: string } {
  return {
    licensePlate: licensePlate.trim(),
    province: province.trim().toUpperCase(),
  };
}

@Injectable()
export class CustomersVehicleRepository {
  constructor(
    @InjectModel(CustomersVehicleEntity.name, 'autoservice')
    private readonly CustomersVehicleEntity: Model<CustomersVehicleEntity>,
  ) {}

  async getVehicleByLicensePlate(
    plate: string,
    province: string,
  ): Promise<ICustomerVehicleRecord | null> {
    return this.CustomersVehicleEntity.findOne({
      ...normalizePlateKey(plate, province),
      ...ACTIVE_VEHICLE_FILTER,
    });
  }

  async createCustomerVehicle(dto: customerVehicleDto, publicId: string) {
    return this.CustomersVehicleEntity.create({
      ...dto,
      ...normalizePlateKey(dto.licensePlate, dto.province),
      status: dto.status.toUpperCase(),
      registrationDt: new Date(),
      createdBy: publicId,
    });
  }

  async updateCustomerVehicleByLicensePlate(
    licensePlate: string,
    province: string,
    dto: updateCustomerVehicleDto,
    publicId: string,
    previousOwner?: VehicleOwnershipRecord,
  ): Promise<ICustomerVehicleRecord | null> {
    return this.CustomersVehicleEntity.findOneAndUpdate(
      {
        ...normalizePlateKey(licensePlate, province),
        ...ACTIVE_VEHICLE_FILTER,
      },
      {
        $set: {
          ...dto,
          ...(dto.licensePlate
            ? { licensePlate: dto.licensePlate.trim() }
            : {}),
          province: dto.province?.trim().toUpperCase(),
          status: dto.status?.toUpperCase(),
          updatedBy: publicId,
          updatedDt: new Date(),
        },
        ...(previousOwner
          ? { $push: { ownershipHistory: previousOwner } }
          : {}),
      },
      { new: true },
    );
  }

  /**
   * The current owner of an active vehicle, or null when the vehicle does not
   * exist or was deleted. Work orders keep this as their owner (F-040).
   */
  async findOwnerById(
    vehicleId: string,
    session?: ClientSession,
  ): Promise<VehicleOwnerSnapshot | null> {
    return this.CustomersVehicleEntity.findOne({
      _id: new Types.ObjectId(vehicleId),
      ...ACTIVE_VEHICLE_FILTER,
    })
      .select(OWNER_SNAPSHOT_FIELDS.join(' '))
      .select('-_id')
      .session(session ?? null)
      .lean<VehicleOwnerSnapshot>();
  }

  async updateStatusById(
    vehicleId: string,
    status: string,
    publicId: string,
    session?: ClientSession,
  ): Promise<ICustomerVehicleRecord | null> {
    return this.CustomersVehicleEntity.findByIdAndUpdate(
      new Types.ObjectId(vehicleId),
      {
        $set: {
          status,
          updatedBy: publicId,
          updatedDt: new Date(),
        },
      },
      { new: true, session },
    );
  }

  /** Soft-deletes one vehicle (F-038). False when it was already gone. */
  async softDeleteById(vehicleId: string, publicId: string): Promise<boolean> {
    const result = await this.CustomersVehicleEntity.updateOne(
      { _id: new Types.ObjectId(vehicleId), ...ACTIVE_VEHICLE_FILTER },
      {
        $set: {
          isDeleted: true,
          deletedAt: new Date(),
          deletedBy: publicId,
          updatedBy: publicId,
          updatedDt: new Date(),
        },
      },
    );
    return result.modifiedCount > 0;
  }

  async findAllWithPaginated(
    pagination: { page: number; limit: number; skip: number },
    query: getVehiclesWithPaginationDto,
    sortBy: SortCriterial,
    allowPhoneSearch = true,
  ) {
    const { page, limit, skip } = pagination;

    const filter: FilterQuery<CustomersVehicleEntity> = {
      ...ACTIVE_VEHICLE_FILTER,
    };
    const normalizeString = (value: unknown): string | undefined => {
      if (typeof value !== 'string') return undefined;
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    };

    const keywordValue = normalizeString(query.keyword);
    if (keywordValue) {
      const keyword = {
        $regex: this.escapeRegExp(keywordValue),
        $options: 'i',
      };
      filter.$or = [
        { licensePlate: keyword },
        { firstname: keyword },
        { lastname: keyword },
        ...(allowPhoneSearch ? [{ phoneNumber: keyword }] : []),
        { 'vehicle.brand': keyword },
        { 'vehicle.model': keyword },
      ];
    }

    const licensePlateValue = normalizeString(query.licensePlate);
    if (licensePlateValue) {
      filter.licensePlate = {
        $regex: this.escapeRegExp(licensePlateValue),
        $options: 'i',
      };
    }

    const provinceValue = normalizeString(query.province);
    if (provinceValue) {
      filter.province = provinceValue.toUpperCase();
    }

    const statusValue = normalizeString(query.status);
    if (statusValue) {
      filter.status = statusValue.toUpperCase();
    }

    const modelValue = normalizeString(query.model);
    if (modelValue) {
      filter['vehicle.modelCode'] = modelValue;
    }

    const brandValue = normalizeString(query.brand);
    if (brandValue) {
      filter['vehicle.brandCode'] = brandValue;
    }

    const sort = this.mapListSort(sortBy);

    const [data, total] = await Promise.all([
      this.CustomersVehicleEntity.find(filter)
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
      this.CustomersVehicleEntity.countDocuments(filter),
    ]);

    return {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      data,
    };
  }

  async getDashboardSummary() {
    const now = new Date();
    const startOfCurrentMonth = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );

    const [summary] = await this.CustomersVehicleEntity.aggregate([
      { $match: ACTIVE_VEHICLE_FILTER },
      {
        $facet: {
          vehicles: [{ $count: 'count' }],
          customers: [
            { $match: { phoneNumber: { $type: 'string', $ne: '' } } },
            { $group: { _id: '$phoneNumber' } },
            { $count: 'count' },
          ],
          brands: [
            { $match: { 'vehicle.brand': { $type: 'string', $ne: '' } } },
            {
              $group: {
                _id: { $ifNull: ['$vehicle.brandCode', '$vehicle.brand'] },
              },
            },
            { $count: 'count' },
          ],
          newVehicles: [
            { $match: { registrationDt: { $gte: startOfCurrentMonth } } },
            { $count: 'count' },
          ],
        },
      },
    ]);

    const count = (key: 'vehicles' | 'customers' | 'brands' | 'newVehicles') =>
      Number(summary?.[key]?.[0]?.count ?? 0);

    return {
      totalVehicles: count('vehicles'),
      totalCustomers: count('customers'),
      totalBrands: count('brands'),
      newVehicles: count('newVehicles'),
    };
  }

  private mapListSort(sortBy: SortCriterial | null): SortCriterial {
    const fieldMap: Record<string, string> = {
      plateNumber: 'licensePlate',
      ownerName: 'firstname',
      brand: 'vehicle.brand',
      model: 'vehicle.model',
      mileage: 'mileage',
      registrationDt: 'registrationDt',
      lastServiceDate: 'registrationDt',
      status: 'status',
    };

    if (!sortBy || !Object.keys(sortBy).length) {
      return { registrationDt: 'desc' };
    }

    const mappedSort = Object.entries(sortBy).reduce<SortCriterial>(
      (result, [field, direction]) => {
        const databaseField = fieldMap[field];
        if (databaseField) result[databaseField] = direction;
        return result;
      },
      {},
    ) || { registrationDt: 'desc' };

    return Object.keys(mappedSort).length
      ? mappedSort
      : { registrationDt: 'desc' };
  }

  private escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
}
