import { Injectable } from '@nestjs/common';
import { PoliciesRepository } from 'src/repository/permissions/policies.repository';

/**
 * How long a role's permissions are reused before `policies` is read again.
 * A policy change reaches every user of the role within this time (F-009).
 */
export const ROLE_PERMISSIONS_TTL_MS = 30_000;

interface CachedPermissions {
  expiresAt: number;
  permissions: Promise<readonly string[]>;
}

/**
 * Resolves a role's permissions from the `policies` collection, the single
 * source of truth (F-009). The copy stored on each user is no longer used to
 * authorize requests.
 */
@Injectable()
export class RolePermissionsService {
  private readonly cache = new Map<string, CachedPermissions>();

  constructor(private readonly policiesRepository: PoliciesRepository) {}

  getPermissions(role: string): Promise<readonly string[]> {
    const now = Date.now();
    const cached = this.cache.get(role);
    if (cached && cached.expiresAt > now) return cached.permissions;

    // Concurrent requests for the same role share one query.
    const permissions = this.loadPermissions(role);
    this.cache.set(role, {
      expiresAt: now + ROLE_PERMISSIONS_TTL_MS,
      permissions,
    });
    // A failed read must not stay cached for the whole TTL.
    permissions.catch(() => this.cache.delete(role));
    return permissions;
  }

  private async loadPermissions(role: string): Promise<readonly string[]> {
    // A role without a policy gets no permissions (default-deny).
    const permissions =
      await this.policiesRepository.getPermissionsByRole(role);
    return Object.freeze([...(permissions ?? [])]);
  }
}
