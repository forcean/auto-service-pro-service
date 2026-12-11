import type { Types } from 'mongoose';
import { EVehicleStatus } from '../enums/customers-vehicle.enum';
import { IVehicles } from './vehicles.interface';

export interface ICustomerVehicleRecord {
  _id: Types.ObjectId;
  customerId?: Types.ObjectId;
  billingName?: string;
  taxId?: string;
  billingAddress?: string;
  branchNo?: string;
  firstname: string;
  lastname: string;
  phoneNumber: string;
  licensePlate: string;
  province: string;
  status: EVehicleStatus;
  vin: string;
  engine_no: string;
  color: string;
  mileage: string;
  vehicle: IVehicles;
  registrationDt: Date;
  createdBy: string;
  updatedDt?: Date;
  updatedBy?: string;
}
