import { startTestDatabase, type TestDatabase } from './database';

describe('integration database', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await startTestDatabase();
  });

  afterAll(async () => {
    await db?.stop();
  });

  it('runs as a replica set', async () => {
    const hello = (await db.connection.db!.admin().command({ hello: 1 })) as {
      setName?: string;
    };
    expect(hello.setName).toBeDefined();
  });
});
