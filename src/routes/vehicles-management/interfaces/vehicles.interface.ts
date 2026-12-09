import { Types } from 'mongoose';
import { EVehicleStatus } from '../enums/customers-vehicle.enum';

export interface IVehicleBrands {
  name: string;
  code: string;
}

export interface IVehicleBrandsResponse {
  vehicleBrands: IVehicleBrands[];
}

export interface IIVehicleModels {
  model: string;
  modelCode: string;
  generation: string;
}

export interface IVehicleModelsResponse {
  vehicleModels: IIVehicleModels[];
}

export interface IEngines {
  code: string;
  fuel: string;
}

export interface IVehicles {
  id: Types.ObjectId;
  brand: string;
  brandCode: string;
  model: string;
  modelCode: string;
  generation: string;
  platform: string;
  yearFrom: number;
  yearTo: number;
  engines: IEngines[];
  isActive: boolean;
}

export interface IVehicleResponse {
  vehicles: IVehicles;
}

export interface ICustomerVehicle {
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
