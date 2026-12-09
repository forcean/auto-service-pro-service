import { EUserRole } from 'src/common/dto/roles.enum';
import { BusinessException } from 'src/common/exceptions/business.exception';

/**
 * Owner decision D7: the roles that register and update customers and their
 * vehicles at intake.
 */
export const INTAKE_ROLES: ReadonlySet<string> = new Set([
  EUserRole.SystemOwner,
  EUserRole.Admin,
  EUserRole.Manager,
  EUserRole.Sale,
]);

export function assertIntakeRole(role: string): void {
  if (!INTAKE_ROLES.has(role)) {
    throw new BusinessException(
      '4030',
      'Only system owner, admin, manager or sales can register or update customers and vehicles',
    );
  }
}
