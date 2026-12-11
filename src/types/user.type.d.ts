import type { Types } from 'mongoose';
import type { EUserRole } from 'src/common/dto/roles.enum';

export type AuthUser = {
  id: string;
  branchId?: string | Types.ObjectId;
  publicId: string;
  email: string;
  firstname: string;
  lastname: string;
  role: EUserRole;
  activeFlag: boolean;
  permissions: string[];
};
