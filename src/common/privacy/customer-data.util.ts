const PHONE_VISIBLE_ROLES = new Set(['SO', 'ADM', 'MNG', 'SAL']);
const MECHANIC_PRIVATE_FIELDS = new Set([
  'customerId',
  'taxId',
  'billingAddress',
]);
const MECHANIC_FINANCIAL_FIELDS = new Set(['totalAmount', 'totalSpend']);
const CUSTOMER_PHONE_FIELDS = new Set([
  'phoneNumber',
  'phoneNumberNormalized',
  'phone',
  'mobile',
  'customerPhone',
  'ownerPhone',
]);

/**
 * Keep customer names available to every authenticated workshop role while
 * removing direct-contact fields from roles that do not operate customer calls.
 */
export function sanitizeCustomerDataForRole<T>(value: T, role: string): T {
  const hiddenFields = new Set<string>();
  if (!PHONE_VISIBLE_ROLES.has(role)) {
    for (const field of CUSTOMER_PHONE_FIELDS) hiddenFields.add(field);
  }
  if (role === 'MEC') {
    for (const field of MECHANIC_PRIVATE_FIELDS) hiddenFields.add(field);
    for (const field of MECHANIC_FINANCIAL_FIELDS) hiddenFields.add(field);
  }
  if (!hiddenFields.size) return value;

  const sanitize = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(sanitize);
    if (!input || typeof input !== 'object' || input instanceof Date)
      return input;

    const document = input as { toObject?: () => unknown };
    if (typeof document.toObject === 'function')
      return sanitize(document.toObject());

    const prototype = Object.getPrototypeOf(input);
    if (prototype !== Object.prototype && prototype !== null) return input;

    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(input)) {
      if (hiddenFields.has(key)) continue;
      output[key] = sanitize(item);
    }
    return output;
  };

  return sanitize(value) as T;
}
