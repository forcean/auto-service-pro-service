// B12: align the `policies` collection with owner decisions D8, D12, D14, D15.
//
// Run with mongosh against the target database, AFTER deploying the matching
// code (B11/B13) or in the same release window:
//
//   mongosh "$MONGO_URI" --file scripts/policies/2026-12-09-owner-decisions.mongosh.js
//
// Every statement is idempotent ($addToSet / $pull), so running it twice is
// harmless. Permissions are copied onto each user at login (F-009): users must
// log in again before the change reaches them.

const changes = [
  // D15: quotation approve/reject is gated by approve:quotation.
  {
    filter: { role: { $in: ['SO', 'ADM', 'MNG', 'SAL'] } },
    update: { $addToSet: { permissions: 'approve:quotation' } },
    note: 'D15 approve:quotation for SO, ADM, MNG, SAL',
  },
  // D12: the "mark VAT-exempt" action. ACC already holds it.
  {
    filter: { role: { $in: ['SO', 'ADM', 'MNG', 'ACC'] } },
    update: { $addToSet: { permissions: 'exempt-vat:quotation' } },
    note: 'D12 exempt-vat:quotation for SO, ADM, MNG, ACC',
  },
  // D8: SO sees and edits customer CRM data.
  {
    filter: { role: 'SO' },
    update: {
      $addToSet: {
        permissions: { $each: ['view:customer-crm', 'update:customer-crm'] },
      },
    },
    note: 'D8 customer CRM for SO',
  },
  // D8 + D14: ACC loses customer edit, full phone numbers and the control centre.
  {
    filter: { role: 'ACC' },
    update: {
      $pull: {
        permissions: {
          $in: ['update:customer-crm', 'view:customer-phone', 'view:operations'],
        },
      },
    },
    note: 'D8/D14 remove customer edit, phone and operations from ACC',
  },
];

for (const change of changes) {
  const result = db.policies.updateMany(change.filter, change.update);
  print(
    `${change.note}: matched ${result.matchedCount}, modified ${result.modifiedCount}`,
  );
}

// Show the result for review.
db.policies
  .find({}, { _id: 0, role: 1, permissions: 1 })
  .sort({ role: 1 })
  .forEach((policy) => {
    const relevant = policy.permissions.filter((permission) =>
      [
        'approve:quotation',
        'exempt-vat:quotation',
        'view:customer-crm',
        'update:customer-crm',
        'view:customer-phone',
        'view:operations',
      ].includes(permission),
    );
    print(`${policy.role}: ${relevant.join(', ')}`);
  });
