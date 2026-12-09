import { Injectable } from '@nestjs/common';
import { ClientSession, FilterQuery, Model } from 'mongoose';
import { VehiclesEntity } from './vehicles.schema';
import { InjectModel } from '@nestjs/mongoose';
import { vehiclesDto } from 'src/routes/vehicles-management/dtos/vehicles.dto';

@Injectable()
export class VehiclesRepository {
  constructor(
    @InjectModel(VehiclesEntity.name, 'autoservice')
    private readonly vehiclesEntity: Model<VehiclesEntity>,
  ) {}

  async createVehicle(data: vehiclesDto, session?: ClientSession) {
    const query: FilterQuery<VehiclesEntity> = {
      ...data,
      isActive: true,
    };
    if (session) {
      const [created] = await this.vehiclesEntity.create([query], { session });
      return created;
    }
    return await this.vehiclesEntity.create(query);
  }

  async getVehicles(
    brand: string,
    model: string,
    generation: string,
    isActive?: boolean,
    session?: ClientSession,
  ) {
    const query: FilterQuery<VehiclesEntity> = {
      brandCode: brand,
      modelCode: model,
      generation: generation,
    };

    if (isActive !== undefined) {
      query.isActive = isActive;
    }
    const vehicleQuery = this.vehiclesEntity.findOne(query);
    if (session) {
      vehicleQuery.session(session);
    }
    return await vehicleQuery.exec();
  }

  async getAllVehicles() {
    return this.vehiclesEntity
      .find()
      .sort({ brandCode: 1, model: 1, generation: 1 });
  }

  async updateVehicleBrandName(
    brandCode: string,
    brand: string,
    session: ClientSession,
  ) {
    return this.vehiclesEntity.updateMany(
      { brandCode },
      { $set: { brand } },
      { session },
    );
  }

  async updateVehiclesByCatalogKey(
    key: { brandCode: string; modelCode: string; generation: string },
    data: Partial<VehiclesEntity>,
    session: ClientSession,
  ) {
    return this.vehiclesEntity.updateMany(key, { $set: data }, { session });
  }

  async getVehicleById(vehicleId: string) {
    const query: FilterQuery<VehiclesEntity> = { _id: vehicleId };
    return await this.vehiclesEntity.findOne(query);
  }
}
