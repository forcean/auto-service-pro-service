import type { Types } from 'mongoose';

export type AuthUser = {
  id: string;
  branchId?: string | Types.ObjectId;
  publicId: string;
  email: string;
  firstname: string;
  lastname: string;
  role: string;
  activeFlag: boolean;
  permissions: string[];
};
