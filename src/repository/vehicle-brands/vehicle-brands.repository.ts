import { Injectable } from '@nestjs/common';
import { ClientSession, FilterQuery, Model } from 'mongoose';
import { VehicleBrandsEntity } from './vehicle-brands.schema';
import { InjectModel } from '@nestjs/mongoose';

@Injectable()
export class VehicleBrandsRepository {
  constructor(
    @InjectModel(VehicleBrandsEntity.name, 'autoservice')
    private readonly vehicleBrandsEntity: Model<VehicleBrandsEntity>,
  ) {}

  async getVehicleBrands(isActive?: boolean) {
    const query: FilterQuery<VehicleBrandsEntity> = {};
    if (isActive !== undefined) {
      query.isActive = isActive;
    }
    return await this.vehicleBrandsEntity.find(query);
  }

  async getVehicleBrandByCode(brandCode: string) {
    return this.vehicleBrandsEntity.findOne({ brandCode });
  }

  async getVehicleBrandByName(brand: string) {
    return this.vehicleBrandsEntity.findOne({ brand });
  }

  async createVehicleBrand(data: { brand: string; brandCode: string }) {
    return this.vehicleBrandsEntity.create({ ...data, isActive: true });
  }

  async updateVehicleBrandByCode(
    brandCode: string,
    brand: string,
    session: ClientSession,
  ) {
    return this.vehicleBrandsEntity.findOneAndUpdate(
      { brandCode },
      { $set: { brand } },
      { new: true, session },
    );
  }
}
