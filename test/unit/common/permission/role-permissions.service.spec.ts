import {
  ROLE_PERMISSIONS_TTL_MS,
  RolePermissionsService,
} from 'src/common/permission/role-permissions.service';

describe('RolePermissionsService (F-009)', () => {
  const getPermissionsByRole = jest.fn();
  let service: RolePermissionsService;

  beforeEach(() => {
    jest.useFakeTimers();
    getPermissionsByRole.mockReset();
    service = new RolePermissionsService({ getPermissionsByRole } as never);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reads the role policy', async () => {
    getPermissionsByRole.mockResolvedValue(['view:invoices']);

    await expect(service.getPermissions('ACC')).resolves.toEqual([
      'view:invoices',
    ]);
    expect(getPermissionsByRole).toHaveBeenCalledWith('ACC');
  });

  it('gives a role without a policy no permissions', async () => {
    getPermissionsByRole.mockResolvedValue(undefined);
    await expect(service.getPermissions('XYZ')).resolves.toEqual([]);
  });

  it('reuses the result within the TTL and shares concurrent reads', async () => {
    getPermissionsByRole.mockResolvedValue(['view:invoices']);

    await Promise.all([
      service.getPermissions('ACC'),
      service.getPermissions('ACC'),
    ]);
    jest.advanceTimersByTime(ROLE_PERMISSIONS_TTL_MS - 1);
    await service.getPermissions('ACC');

    expect(getPermissionsByRole).toHaveBeenCalledTimes(1);
  });

  it('picks up a policy change after the TTL', async () => {
    getPermissionsByRole.mockResolvedValueOnce(['delete:vehicle']);
    await service.getPermissions('MNG');

    getPermissionsByRole.mockResolvedValueOnce([]);
    jest.advanceTimersByTime(ROLE_PERMISSIONS_TTL_MS);

    await expect(service.getPermissions('MNG')).resolves.toEqual([]);
  });

  it('does not keep a failed read', async () => {
    getPermissionsByRole.mockRejectedValueOnce(new Error('db down'));
    await expect(service.getPermissions('ACC')).rejects.toThrow('db down');

    getPermissionsByRole.mockResolvedValueOnce(['view:invoices']);
    await expect(service.getPermissions('ACC')).resolves.toEqual([
      'view:invoices',
    ]);
  });
});
