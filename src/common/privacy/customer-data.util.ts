import { EUserRole } from 'src/common/dto/roles.enum';

/**
 * Customer data visibility per role, owner decision D8 (PDPA, data
 * minimisation). Masking happens on the server so hidden data never reaches
 * the browser.
 *
 * | Data                         | SO ADM MNG SAL | ACC          | STC, MEC        |
 * |------------------------------|----------------|--------------|-----------------|
 * | Name                         | full           | full         | first name only |
 * | Phone                        | full           | last 4 digits| hidden          |
 * | Tax id, billing address      | full           | full         | hidden          |
 * | Invoice amounts, spending    | yes            | yes          | hidden          |
 * | Vehicle documents            | yes            | no           | no              |
 * | Search customers by phone    | yes            | no           | no              |
 */

/** Roles that serve the customer directly and see the full record. */
export const CUSTOMER_FACING_ROLES: ReadonlySet<string> = new Set([
  EUserRole.SystemOwner,
  EUserRole.Admin,
  EUserRole.Manager,
  EUserRole.Sale,
]);

type FieldRule = 'hide' | 'maskPhone' | 'firstNameOnly';

const PHONE_FIELDS = [
  'phoneNumber',
  'phoneNumberNormalized',
  'phone',
  'mobile',
  'customerPhone',
  'ownerPhone',
];
const TAX_FIELDS = [
  'taxId',
  'billingAddress',
  'branchNo',
  'billingName',
  'billingParty',
];
const SURNAME_FIELDS = ['lastname'];
const FULL_NAME_FIELDS = ['customerName', 'ownerName'];
const FINANCIAL_FIELDS = [
  'totalAmount',
  'totalSpend',
  'totalSpent',
  'customerCredits',
  'invoice',
  'invoices',
];

const rules = (
  entries: Array<[readonly string[], FieldRule]>,
): ReadonlyMap<string, FieldRule> =>
  new Map(
    entries.flatMap(([fields, rule]) =>
      fields.map((field): [string, FieldRule] => [field, rule]),
    ),
  );

const NON_CUSTOMER_FACING_RULES = rules([
  [PHONE_FIELDS, 'hide'],
  [TAX_FIELDS, 'hide'],
  [SURNAME_FIELDS, 'hide'],
  [FULL_NAME_FIELDS, 'firstNameOnly'],
  [FINANCIAL_FIELDS, 'hide'],
]);

const FIELD_RULES_BY_ROLE: Readonly<
  Record<string, ReadonlyMap<string, FieldRule>>
> = {
  [EUserRole.Accountant]: rules([[PHONE_FIELDS, 'maskPhone']]),
  [EUserRole.StockController]: NON_CUSTOMER_FACING_RULES,
  [EUserRole.Mechanic]: rules([
    [PHONE_FIELDS, 'hide'],
    [TAX_FIELDS, 'hide'],
    [SURNAME_FIELDS, 'hide'],
    [FULL_NAME_FIELDS, 'firstNameOnly'],
    [FINANCIAL_FIELDS, 'hide'],
    [['customerId'], 'hide'],
  ]),
};

/** Shows only the last four digits, e.g. `xxx-xxx-1234`. */
export function maskPhoneNumber(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const digits = value.replace(/\D/g, '');
  if (digits.length < 4) return 'xxx';
  return `xxx-xxx-${digits.slice(-4)}`;
}

function firstNameOnly(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return value.trim().split(/\s+/)[0] ?? '';
}

function rulesForRole(role: string): ReadonlyMap<string, FieldRule> | null {
  if (CUSTOMER_FACING_ROLES.has(role)) return null;
  // An unknown role gets the most restrictive view.
  return FIELD_RULES_BY_ROLE[role] ?? FIELD_RULES_BY_ROLE[EUserRole.Mechanic];
}

export function canSearchCustomersByPhone(role: string): boolean {
  return CUSTOMER_FACING_ROLES.has(role);
}

export function canViewVehicleDocuments(role: string): boolean {
  return CUSTOMER_FACING_ROLES.has(role);
}

export function sanitizeCustomerDataForRole<T>(value: T, role: string): T {
  const fieldRules = rulesForRole(role);
  if (!fieldRules) return value;

  const apply = (rule: FieldRule, item: unknown): unknown => {
    if (rule === 'maskPhone') return maskPhoneNumber(item);
    return firstNameOnly(item);
  };

  const sanitize = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(sanitize);
    if (!input || typeof input !== 'object' || input instanceof Date)
      return input;

    const document = input as { toObject?: () => unknown };
    if (typeof document.toObject === 'function')
      return sanitize(document.toObject());

    const prototype = Object.getPrototypeOf(input) as unknown;
    if (prototype !== Object.prototype && prototype !== null) return input;

    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(input)) {
      const rule = fieldRules.get(key);
      if (rule === 'hide') continue;
      output[key] = rule ? apply(rule, item) : sanitize(item);
    }
    return output;
  };

  return sanitize(value) as T;
}
