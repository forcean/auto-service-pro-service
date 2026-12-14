import 'reflect-metadata';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { createContext, runInContext } from 'vm';
import { Mongoose, Schema, SchemaType, Types } from 'mongoose';

/**
 * F-064: `@Prop({ type: Types.ObjectId })` passes the BSON class, which
 * Mongoose treats as Mixed. A Mixed reference is never cast, so string ids get
 * stored and ObjectId queries stop matching them. These tests keep schemas
 * from regressing and keep the data migration in step with them.
 */

/** Paths that hold free-form data on purpose. */
const INTENDED_MIXED_PATHS = new Set([
  'customersVehicle.vehicle',
  'productBrands.logo',
  'products.price',
  'products.spec',
  'products.vehicles.$',
  'products.media.$',
]);

const REPOSITORY_DIR = join(__dirname, '../../../src/repository');

const MIGRATION_SCRIPT = join(
  __dirname,
  '../../../scripts/migrations/2026-12-11-objectid-fields.mongosh.js',
);

interface RegisteredSchema {
  collection: string;
  schema: Schema;
}

interface ArraySchemaType extends SchemaType {
  caster?: SchemaType;
  schema?: Schema;
}

function findSchemaFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return findSchemaFiles(path);
    return entry.name.endsWith('.schema.ts') ? [path] : [];
  });
}

/** Pairs each `XSchema` export with its `XEntity` class, as forFeature does. */
function loadRegisteredSchemas(): RegisteredSchema[] {
  const mongoose = new Mongoose();
  return findSchemaFiles(REPOSITORY_DIR).flatMap((file) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const loaded: unknown = require(file);
    const exports = loaded as Record<string, unknown>;
    return Object.entries(exports).flatMap(([name, value]) => {
      const entity = exports[name.replace(/Schema$/, 'Entity')];
      if (!(value instanceof Schema) || typeof entity !== 'function') return [];
      const { collection } = mongoose.model<Record<string, unknown>>(
        entity.name,
        value,
      );
      return [{ collection: collection.collectionName, schema: value }];
    });
  });
}

/** Visits every leaf path, descending into subdocuments and arrays of them. */
function walkPaths(
  schema: Schema,
  visit: (path: string, type: SchemaType) => void,
  prefix = '',
): void {
  schema.eachPath((path, type: ArraySchemaType) => {
    const fullPath = `${prefix}${path}`;
    visit(fullPath, type);
    if (type.instance === 'Array' && type.caster && !type.schema) {
      visit(`${fullPath}.$`, type.caster);
    }
    if (type.schema) walkPaths(type.schema, visit, `${fullPath}.`);
  });
}

function collectPaths(
  registered: RegisteredSchema[],
  matches: (type: SchemaType) => boolean,
): Map<string, string[]> {
  const byCollection = new Map<string, string[]>();
  for (const { collection, schema } of registered) {
    walkPaths(schema, (path, type) => {
      if (path === '_id' || path.endsWith('._id') || !matches(type)) return;
      byCollection.set(collection, [
        ...(byCollection.get(collection) ?? []),
        path,
      ]);
    });
  }
  return byCollection;
}

function readMigrationPaths(): Record<string, string[]> {
  const source = readFileSync(MIGRATION_SCRIPT, 'utf8');
  const match = /const OBJECT_ID_PATHS = (\{[\s\S]*?\n\});/.exec(source);
  if (!match) throw new Error('OBJECT_ID_PATHS not found in migration script');
  return JSON.parse(match[1]) as Record<string, string[]>;
}

describe('schema types (F-064)', () => {
  const registered = loadRegisteredSchemas();

  it('finds the schemas it checks', () => {
    expect(registered.length).toBeGreaterThan(30);
  });

  it('declares no unintended Mixed paths', () => {
    const mixed = [
      ...collectPaths(registered, (type) => type.instance === 'Mixed'),
    ].flatMap(([collection, paths]) =>
      paths.map((path) => `${collection}.${path}`),
    );

    expect(mixed.filter((path) => !INTENDED_MIXED_PATHS.has(path))).toEqual([]);
  });

  it('lists every ObjectId path in the migration script', () => {
    const fromSchemas = Object.fromEntries(
      [...collectPaths(registered, (type) => type.instance === 'ObjectId')].map(
        ([collection, paths]) => [collection, [...paths].sort()],
      ),
    );
    const fromScript = Object.fromEntries(
      Object.entries(readMigrationPaths()).map(([collection, paths]) => [
        collection,
        [...paths].sort(),
      ]),
    );

    expect(fromScript).toEqual(fromSchemas);
  });
});

interface FakeDocument {
  _id: Types.ObjectId;
  [field: string]: unknown;
}

interface UpdateOne {
  updateOne: {
    filter: { _id: Types.ObjectId };
    update: { $set: Record<string, unknown> };
  };
}

/** Runs the migration script against in-memory collections. */
function runMigration(
  collections: Record<string, FakeDocument[]>,
  apply: boolean,
): { writes: Map<string, UpdateOne[]>; output: string[] } {
  const writes = new Map<string, UpdateOne[]>();
  const output: string[] = [];
  const collection = (name: string) => {
    const documents = collections[name] ?? [];
    // Each test builds a fresh fixture, so the script may mutate these rows.
    const cursor = () => ({
      toArray: () => documents,
      forEach: (visit: (document: FakeDocument) => void) =>
        documents.forEach(visit),
    });
    return {
      find: cursor,
      bulkWrite: (operations: UpdateOne[]) =>
        writes.set(name, [...(writes.get(name) ?? []), ...operations]),
    };
  };
  const db = new Proxy(
    { getCollection: collection },
    {
      get: (target, property: string) =>
        property === 'getCollection'
          ? target.getCollection
          : collection(property),
    },
  );
  const context = createContext({
    db,
    ObjectId: Types.ObjectId,
    print: (line: string) => output.push(line),
    APPLY: apply,
  });
  runInContext(readFileSync(MIGRATION_SCRIPT, 'utf8'), context);
  return { writes, output };
}

describe('F-064 migration script', () => {
  const productId = new Types.ObjectId();
  const vehicleId = new Types.ObjectId();
  const userId = new Types.ObjectId();
  const unknownUserId = new Types.ObjectId();

  const fixture = (): Record<string, FakeDocument[]> => ({
    users: [{ _id: userId, publicId: 'emp-7' }],
    stock_movements: [
      { _id: new Types.ObjectId(), productId: productId.toHexString() },
      { _id: new Types.ObjectId(), productId },
      { _id: new Types.ObjectId(), productId: 'not-an-id' },
    ],
    work_orders: [
      {
        _id: new Types.ObjectId(),
        vehicleId: { _id: vehicleId, licensePlate: 'AB-1' },
        createdBy: userId,
        updatedBy: unknownUserId,
      },
    ],
    work_order_tasks: [
      {
        _id: new Types.ObjectId(),
        mechanics: [
          { mechanicId: userId.toHexString(), name: 'A' },
          { mechanicId: userId },
        ],
      },
    ],
  });

  it('changes nothing in a dry run', () => {
    const { writes, output } = runMigration(fixture(), false);

    expect(writes.size).toBe(0);
    expect(output).toContain(
      '  stock_movements        1 value(s) in 1 document(s)',
    );
  });

  it('converts hex strings and embedded documents to ObjectId', () => {
    const { writes } = runMigration(fixture(), true);

    const [movement] = writes.get('stock_movements') ?? [];
    expect(writes.get('stock_movements')).toHaveLength(1);
    expect(movement.updateOne.update.$set.productId).toBeInstanceOf(
      Types.ObjectId,
    );
    expect(String(movement.updateOne.update.$set.productId)).toBe(
      productId.toHexString(),
    );

    const [task] = writes.get('work_order_tasks') ?? [];
    const mechanics = task.updateOne.update.$set.mechanics as {
      mechanicId: unknown;
      name?: string;
    }[];
    expect(mechanics.map((mechanic) => mechanic.mechanicId)).toEqual([
      userId,
      userId,
    ]);
    expect(mechanics[0].name).toBe('A');
  });

  it('maps user audit ObjectIds to publicId', () => {
    const { writes } = runMigration(fixture(), true);

    const updates = (writes.get('work_orders') ?? []).map(
      (write) => write.updateOne.update.$set,
    );
    expect(updates).toContainEqual(
      expect.objectContaining({ vehicleId: vehicleId }),
    );
    expect(updates).toContainEqual(
      expect.objectContaining({
        createdBy: 'emp-7',
        updatedBy: unknownUserId.toHexString(),
      }),
    );
  });

  it('reports values it cannot convert and leaves them', () => {
    const { output } = runMigration(fixture(), true);

    expect(output.join('\n')).toContain('1 value(s) left as they are');
  });
});
