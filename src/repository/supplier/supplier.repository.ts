import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { SupplierDocument, SupplierEntity } from './supplier.schema';

@Injectable()
export class SupplierRepository {
  constructor(
    @InjectModel(SupplierEntity.name, 'autoservice')
    private readonly model: Model<SupplierDocument>,
  ) {}

  async create(data: Omit<SupplierEntity, 'active'>) {
    const [supplier] = await this.model.create([{ ...data, active: true }]);
    return supplier.toObject();
  }

  list() {
    return this.model.find({ active: true }).sort({ name: 1 }).lean();
  }

  findActive(id: string) {
    if (!Types.ObjectId.isValid(id)) return null;
    return this.model.findOne({ _id: id, active: true }).lean();
  }
}
