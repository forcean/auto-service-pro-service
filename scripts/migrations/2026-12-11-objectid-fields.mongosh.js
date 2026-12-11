// F-064: store reference fields with the types the schemas now declare.
//
// The schemas used to declare these fields as `type: Types.ObjectId` (the BSON
// class). Mongoose reads that as Mixed, so it never cast them, and every writer
// stored whatever it held: some ObjectIds, some 24-hex strings, a few whole
// embedded documents. The schemas now use Schema.Types.ObjectId, so Mongoose
// casts query values to ObjectId. Rows still holding a string no longer match
// those queries, and $lookup joins on them already missed.
//
//   1. OBJECT_ID_PATHS: a 24-hex string, or an embedded document with an _id,
//      becomes an ObjectId. Other values are reported and left alone.
//   2. USER_REF_PATHS: the user audit fields now hold the acting user's
//      publicId (a String). Values stored as ObjectId are mapped to that user's
//      publicId, or to the hex string when no such user exists.
//
// Dry run (default): counts what would change, changes nothing.
//
//   mongosh "$MONGO_URI" --file scripts/migrations/2026-12-11-objectid-fields.mongosh.js
//
// Apply (stop the app first, so no writer races the rewrite):
//
//   mongosh "$MONGO_URI" --eval "var APPLY = true" \
//     --file scripts/migrations/2026-12-11-objectid-fields.mongosh.js
//
// Running it again is safe: converted values no longer match.
//
// OBJECT_ID_PATHS must stay valid JSON and in step with the schemas: the unit
// test src/repository/schema-types.spec.ts compares them.

const apply = typeof APPLY !== 'undefined' && APPLY === true;
print(apply ? 'Mode: APPLY' : 'Mode: dry run (pass APPLY = true to change data)');

const OBJECT_ID_PATHS = {
  "appointments": ["branchId", "vehicleId", "workOrderId"],
  "customer_credits": ["branchId", "customerId", "allocations.invoiceId"],
  "customersVehicle": ["customerId", "ownershipHistory.customerId"],
  "daily_closings": ["branchId"],
  "invoices": ["branchId", "workOrderId", "quotationId", "items.productId"],
  "menus": ["parentId"],
  "part_issues": ["branchId", "quotationId", "items.productId"],
  "purchase_orders": ["branchId", "supplierId", "items.productId", "receipts.productId"],
  "quotation_presets": ["items.productId"],
  "quotations": ["branchId", "workOrderId", "additionalProblemId", "items.productId"],
  "service_histories": ["branchId", "workOrderId", "vehicleId", "invoiceId"],
  "stock_counts": ["branchId", "items.productId"],
  "stock_movements": ["branchId", "productId"],
  "stocks": ["branchId", "productId", "warehouseId"],
  "users": ["branchId"],
  "vehicle_documents": ["vehicleId"],
  "warranty_claims": ["branchId", "originalWorkOrderId", "vehicleId", "followUpWorkOrderId"],
  "work_order_payments": ["branchId", "workOrderId", "creditTransfers.customerId"],
  "work_order_tasks": ["branchId", "additionalProblems.reportedAgainstQuotationId", "mechanics.mechanicId", "assignmentHistory.previousMechanics.mechanicId", "assignmentHistory.nextMechanics.mechanicId"],
  "work_orders": ["branchId", "vehicleId", "ownerSnapshot.customerId", "appointmentId", "warrantyClaimId", "pickupAppointmentId", "currentQuotationId", "invoiceId", "advisorId"]
};

const USER_REF_PATHS = {
  part_issues: ['requestedBy', 'issuedBy'],
  quotations: ['createdBy', 'updatedBy', 'approvalHistory.approvedBy'],
  work_orders: ['createdBy', 'updatedBy'],
};

const HEX_24 = /^[0-9a-fA-F]{24}$/;
const BATCH_SIZE = 500;

const isObjectId = (value) => value instanceof ObjectId;

function toObjectId(value) {
  if (isObjectId(value)) return value;
  if (typeof value === 'string' && HEX_24.test(value)) return new ObjectId(value);
  if (value && typeof value === 'object' && !isObjectId(value) && !Array.isArray(value)) {
    return toObjectId(value._id);
  }
  return undefined;
}

const publicIdByUserId = new Map(
  db.users
    .find({}, { publicId: 1 })
    .toArray()
    .filter((user) => typeof user.publicId === 'string')
    .map((user) => [user._id.toHexString(), user.publicId]),
);

const toUserRef = (value) =>
  isObjectId(value) ? publicIdByUserId.get(value.toHexString()) ?? value.toHexString() : undefined;

// Walks `segments` from `node`, replacing each leaf the converter accepts. A
// segment that lands on an array is applied to every element, as MongoDB's
// dotted paths are. Returns how many leaves changed; unconvertible leaves go to
// `rejected`.
function convertAt(node, segments, convert, needsConversion, rejected) {
  if (node === null || node === undefined) return 0;
  if (Array.isArray(node)) {
    return node.reduce((sum, item) => sum + convertAt(item, segments, convert, needsConversion, rejected), 0);
  }
  if (typeof node !== 'object') return 0;
  const [head, ...rest] = segments;
  if (rest.length) return convertAt(node[head], rest, convert, needsConversion, rejected);

  const value = node[head];
  if (!needsConversion(value)) return 0;
  const converted = convert(value);
  if (converted === undefined) {
    rejected.push(value);
    return 0;
  }
  node[head] = converted;
  return 1;
}

function migrate(collectionName, paths, convert, needsConversion, typeFilter) {
  const collection = db.getCollection(collectionName);
  const topLevel = [...new Set(paths.map((path) => path.split('.')[0]))];
  const filter = { $or: paths.map((path) => ({ [path]: typeFilter })) };
  const projection = Object.fromEntries(topLevel.map((field) => [field, 1]));

  let documents = 0;
  let values = 0;
  const rejected = [];
  let batch = [];
  const flush = () => {
    if (apply && batch.length) collection.bulkWrite(batch, { ordered: false });
    batch = [];
  };

  collection.find(filter, projection).forEach((document) => {
    const changed = paths.reduce(
      (sum, path) => sum + convertAt(document, path.split('.'), convert, needsConversion, rejected),
      0,
    );
    if (!changed) return;
    documents += 1;
    values += changed;
    const $set = Object.fromEntries(topLevel.filter((field) => field in document).map((field) => [field, document[field]]));
    batch.push({ updateOne: { filter: { _id: document._id }, update: { $set } } });
    if (batch.length >= BATCH_SIZE) flush();
  });
  flush();

  print(`  ${collectionName.padEnd(22)} ${values} value(s) in ${documents} document(s)`);
  if (rejected.length) {
    print(`    ${rejected.length} value(s) left as they are (not convertible), e.g. ${JSON.stringify(rejected.slice(0, 3))}`);
  }
}

print('\nReference fields -> ObjectId');
Object.entries(OBJECT_ID_PATHS).forEach(([collectionName, paths]) =>
  migrate(
    collectionName,
    paths,
    toObjectId,
    (value) => value !== null && value !== undefined && !isObjectId(value),
    { $type: ['string', 'object'] },
  ),
);

print('\nUser audit fields -> publicId string');
Object.entries(USER_REF_PATHS).forEach(([collectionName, paths]) =>
  migrate(collectionName, paths, toUserRef, isObjectId, { $type: 'objectId' }),
);

print(apply ? '\nDone.' : '\nDry run only: nothing was changed.');
