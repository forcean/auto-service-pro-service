import { Test, type TestingModule } from '@nestjs/testing';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { Connection } from 'mongoose';
import { RepositoryModule } from 'src/repository/repository.module';

/**
 * A real MongoDB for integration tests (F-016, F-056): a one-node replica set,
 * because transactions refuse a standalone server. Models and indexes come
 * from the production RepositoryModule, so the tests exercise the same
 * schemas, guards and unique indexes.
 */
export interface TestDatabase {
  module: TestingModule;
  connection: Connection;
  /** Empties every collection, keeping the indexes. */
  reset(): Promise<void>;
  stop(): Promise<void>;
}

const START_ATTEMPTS = 3;

/**
 * mongodb-memory-server picks a free port and then starts mongod on it; on a
 * busy machine another process can take the port in between ("Port ... already
 * in use"). A new attempt picks a new port.
 */
async function startReplicaSet(attempt = 1): Promise<MongoMemoryReplSet> {
  try {
    return await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
  } catch (error: unknown) {
    if (attempt >= START_ATTEMPTS) throw error;
    return startReplicaSet(attempt + 1);
  }
}

export async function startTestDatabase(): Promise<TestDatabase> {
  const replSet = await startReplicaSet();
  const module = await Test.createTestingModule({
    imports: [
      MongooseModule.forRoot(replSet.getUri('autoservice_test'), {
        connectionName: 'autoservice',
      }),
      RepositoryModule,
    ],
  }).compile();
  const connection = module.get<Connection>(getConnectionToken('autoservice'));
  // Build every index (and create every collection) before the tests run:
  // collections cannot be created implicitly inside a transaction.
  await Promise.all(
    Object.values(connection.models).map(async (model) => {
      await model.createCollection();
      await model.init();
    }),
  );

  return {
    module,
    connection,
    async reset() {
      await Promise.all(
        Object.values(connection.models).map((model) => model.deleteMany({})),
      );
    },
    async stop() {
      await module.close();
      await replSet.stop();
    },
  };
}

/** Runs the tasks together and sorts the outcomes. */
export async function settleAll<T>(tasks: Array<() => Promise<T>>) {
  const results = await Promise.allSettled(tasks.map((task) => task()));
  return {
    fulfilled: results
      .filter(
        (r): r is PromiseFulfilledResult<Awaited<T>> =>
          r.status === 'fulfilled',
      )
      .map((r) => r.value),
    rejected: results
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .map((r) => r.reason as unknown),
  };
}
