import {
  MongoTopologyCheck,
  supportsTransactions,
} from 'src/config/mongo-topology.check';

describe('MongoTopologyCheck (F-016)', () => {
  const build = (hello: Record<string, unknown>, allowStandalone?: unknown) => {
    const command = jest.fn().mockResolvedValue(hello);
    const connection = { db: { admin: () => ({ command }) } };
    const config = { get: jest.fn().mockReturnValue(allowStandalone) };
    return new MongoTopologyCheck(connection as never, config as never);
  };

  it.each([
    [{ setName: 'rs0' }, true],
    [{ msg: 'isdbgrid' }, true],
    [{}, false],
  ])('treats %j as transaction-capable: %s', (hello, expected) => {
    expect(supportsTransactions(hello)).toBe(expected);
  });

  it('starts against a replica set', async () => {
    await expect(
      build({ setName: 'rs0' }).onApplicationBootstrap(),
    ).resolves.toBeUndefined();
  });

  it('refuses to start against a standalone server', async () => {
    await expect(build({}).onApplicationBootstrap()).rejects.toThrow(
      'replica set',
    );
  });

  it('only warns on a standalone server when explicitly allowed', async () => {
    await expect(
      build({}, 'true').onApplicationBootstrap(),
    ).resolves.toBeUndefined();
  });
});
