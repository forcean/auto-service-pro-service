import { Injectable } from '@nestjs/common';
import { ClientSession, FilterQuery, Model } from 'mongoose';
import { VehicleModelsEntity } from './vehicle-models.schema';
import { InjectModel } from '@nestjs/mongoose';

@Injectable()
export class VehicleModelsRepository {
  constructor(
    @InjectModel(VehicleModelsEntity.name, 'autoservice')
    private readonly vehicleModelsEntity: Model<VehicleModelsEntity>,
  ) {}

  async getModelsByBrand(brand: string, isActive?: boolean) {
    const query: FilterQuery<VehicleModelsEntity> = { brandCode: brand };
    if (isActive !== undefined) {
      query.isActive = isActive;
    }
    return await this.vehicleModelsEntity.find(query);
  }

  async getVehicleModels() {
    return this.vehicleModelsEntity
      .find()
      .sort({ brandCode: 1, model: 1, generation: 1 });
  }

  async getVehicleModel(
    brandCode: string,
    modelCode: string,
    generation: string,
    session?: ClientSession,
  ) {
    const query = this.vehicleModelsEntity.findOne({
      brandCode,
      modelCode,
      generation,
    });
    if (session) {
      query.session(session);
    }
    return query.exec();
  }

  async createVehicleModel(
    data: {
      brandCode: string;
      model: string;
      modelCode: string;
      generation: string;
    },
    session: ClientSession,
  ) {
    const [created] = await this.vehicleModelsEntity.create(
      [{ ...data, isActive: true }],
      { session },
    );
    return created;
  }

  async getVehicleModelById(modelId: string, session: ClientSession) {
    return this.vehicleModelsEntity.findById(modelId).session(session).exec();
  }

  async updateVehicleModelById(
    modelId: string,
    data: {
      brandCode: string;
      model: string;
      modelCode: string;
      generation: string;
    },
    session: ClientSession,
  ) {
    return this.vehicleModelsEntity.findByIdAndUpdate(
      modelId,
      { $set: data },
      { new: true, session },
    );
  }
}
