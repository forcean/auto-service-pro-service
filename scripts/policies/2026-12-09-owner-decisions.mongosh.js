// B12: align the `policies` collection with owner decisions D8, D12, D14, D15
// and D16, and add the billing approval requests menu (D16).
//
// Run with mongosh against the target database, AFTER deploying the matching
// code (B11/B13) or in the same release window:
//
//   mongosh "$MONGO_URI" --file scripts/policies/2026-12-09-owner-decisions.mongosh.js
//
// Every statement is idempotent ($addToSet / $pull / upsert), so running it twice is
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
  // D12: ACC must open a draft quotation to mark it VAT-exempt. Read only:
  // no create, update or delete on quotations.
  {
    filter: { role: 'ACC' },
    update: { $addToSet: { permissions: 'view:quotations' } },
    note: 'D12 view:quotations for ACC (read only, for the VAT-exempt action)',
  },
  // D16: deciding a void or refund request. The requester is refused in code.
  {
    filter: { role: { $in: ['SO', 'ADM', 'MNG'] } },
    update: { $addToSet: { permissions: 'approve:billing-request' } },
    note: 'D16 approve:billing-request for SO, ADM, MNG',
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

// D16: sidebar entry for the approval requests page, under the billing group
// next to Invoices and Payments. Shown to everyone with view:invoices, so
// requesters can follow their requests; only approvers see the decide buttons.
const billingGroupId = ObjectId('60976f26441fb71863f7fd90');
const menuResult = db.menus.updateOne(
  { endpoint: '/billing/approvals' },
  {
    $setOnInsert: {
      _id: ObjectId('8f3c1a52d4e6b7a9c0d1e2f3'),
      seq: 4,
      key: 'view:invoices',
      displayName: 'คำขออนุมัติยกเลิก/คืนเงิน',
      icon: '',
      endpoint: '/billing/approvals',
      activeFlag: true,
      parentId: billingGroupId,
    },
  },
  { upsert: true },
);
print(
  `D16 billing approvals menu: matched ${menuResult.matchedCount}, inserted ${menuResult.upsertedCount}`,
);

// Show the result for review.
db.policies
  .find({}, { _id: 0, role: 1, permissions: 1 })
  .sort({ role: 1 })
  .forEach((policy) => {
    const relevant = policy.permissions.filter((permission) =>
      [
        'approve:quotation',
        'exempt-vat:quotation',
        'approve:billing-request',
        'view:customer-crm',
        'update:customer-crm',
        'view:customer-phone',
        'view:operations',
        'view:quotations',
      ].includes(permission),
    );
    print(`${policy.role}: ${relevant.join(', ')}`);
  });
