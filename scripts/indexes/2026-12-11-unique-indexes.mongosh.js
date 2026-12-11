// C3 (F-007, F-039): prepare the data for two unique indexes and build them.
//
//   users              uniq_user_public_id        { publicId: 1 }
//   customersVehicle   uniq_active_vehicle_plate  { licensePlate: 1, province: 1 }
//                                                 partial: { isDeleted: false }
//
// Dry run (default): reports duplicates and rows to fix, changes nothing.
//
//   mongosh "$MONGO_URI" --file scripts/indexes/2026-12-11-unique-indexes.mongosh.js
//
// Apply: backfills isDeleted, normalises plate keys, builds both indexes. It
// refuses to change anything while duplicates remain: merge or delete those by
// hand first (they hold service history, so the right record is a business
// decision).
//
//   mongosh "$MONGO_URI" --eval "var APPLY = true" \
//     --file scripts/indexes/2026-12-11-unique-indexes.mongosh.js
//
// Run it BEFORE starting the release that contains C3. Otherwise Mongoose's
// automatic index build meets the duplicates, fails, and logs an error, and
// the app runs without the indexes.

const apply = typeof APPLY !== 'undefined' && APPLY === true;
print(apply ? 'Mode: APPLY' : 'Mode: dry run (pass APPLY = true to change data)');

// --- users.publicId --------------------------------------------------------

const duplicateUsers = db.users
  .aggregate([
    { $group: { _id: '$publicId', count: { $sum: 1 }, ids: { $push: '$_id' } } },
    { $match: { count: { $gt: 1 } } },
  ])
  .toArray();

print(`\nusers: ${duplicateUsers.length} duplicated publicId value(s)`);
duplicateUsers.forEach((group) => {
  // A null _id means several users have no publicId at all; the unique index
  // counts that as a duplicate too.
  print(`  publicId ${JSON.stringify(group._id)}: ${group.count} users ${JSON.stringify(group.ids)}`);
});

// --- customersVehicle (licensePlate, province) -----------------------------

const plateKey = {
  licensePlate: { $trim: { input: { $ifNull: ['$licensePlate', ''] } } },
  province: { $toUpper: { $trim: { input: { $ifNull: ['$province', ''] } } } },
};

const missingIsDeleted = db.customersVehicle.countDocuments({
  isDeleted: { $exists: false },
});
print(`\ncustomersVehicle: ${missingIsDeleted} row(s) without isDeleted (backfilled to false)`);

const unnormalised = db.customersVehicle.countDocuments({
  $expr: {
    $or: [
      { $ne: ['$licensePlate', plateKey.licensePlate] },
      { $ne: ['$province', plateKey.province] },
    ],
  },
});
print(`customersVehicle: ${unnormalised} row(s) whose plate or province needs trimming/upper-casing`);

const duplicateVehicles = db.customersVehicle
  .aggregate([
    { $match: { isDeleted: { $ne: true } } },
    {
      $group: {
        _id: plateKey,
        count: { $sum: 1 },
        vehicles: {
          $push: {
            _id: '$_id',
            customerId: '$customerId',
            firstname: '$firstname',
            registrationDt: '$registrationDt',
          },
        },
      },
    },
    { $match: { count: { $gt: 1 } } },
  ])
  .toArray();

print(`customersVehicle: ${duplicateVehicles.length} duplicated plate key(s) among active vehicles`);
duplicateVehicles.forEach((group) => {
  print(`  ${group._id.licensePlate} / ${group._id.province}: ${group.count} vehicles`);
  group.vehicles.forEach((vehicle) => {
    // Show how much history hangs off each copy, to help pick the survivor.
    const workOrders = db.work_orders.countDocuments({ vehicleId: vehicle._id });
    print(
      `    ${vehicle._id} customer ${vehicle.customerId} ${vehicle.firstname} ` +
        `registered ${vehicle.registrationDt} work orders ${workOrders}`,
    );
  });
});

// --- apply -----------------------------------------------------------------

if (!apply) {
  print('\nDry run finished. Nothing was changed.');
} else if (duplicateUsers.length > 0 || duplicateVehicles.length > 0) {
  print('\nDuplicates remain: nothing was changed. Resolve them and run again.');
} else {
  const backfill = db.customersVehicle.updateMany(
    { isDeleted: { $exists: false } },
    { $set: { isDeleted: false } },
  );
  print(`\nBackfilled isDeleted on ${backfill.modifiedCount} vehicle(s)`);

  const normalised = db.customersVehicle.updateMany(
    {
      $expr: {
        $or: [
          { $ne: ['$licensePlate', plateKey.licensePlate] },
          { $ne: ['$province', plateKey.province] },
        ],
      },
    },
    [{ $set: plateKey }],
  );
  print(`Normalised plate keys on ${normalised.modifiedCount} vehicle(s)`);

  db.users.createIndex(
    { publicId: 1 },
    { name: 'uniq_user_public_id', unique: true },
  );
  print('Built users.uniq_user_public_id');

  db.customersVehicle.createIndex(
    { licensePlate: 1, province: 1 },
    {
      name: 'uniq_active_vehicle_plate',
      unique: true,
      partialFilterExpression: { isDeleted: false },
    },
  );
  print('Built customersVehicle.uniq_active_vehicle_plate');
}
