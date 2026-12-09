const MINOR_UNITS_PER_MAJOR_UNIT = 100;

/** Converts a finite major-unit amount to integer minor units using half-away-from-zero rounding. */
export function toMinorUnits(amount: number): number {
  if (!Number.isFinite(amount)) {
    throw new RangeError('Money amount must be finite');
  }

  const scaled =
    (amount + Math.sign(amount) * Number.EPSILON) * MINOR_UNITS_PER_MAJOR_UNIT;
  const minorUnits = Math.round(scaled);
  if (!Number.isSafeInteger(minorUnits)) {
    throw new RangeError('Money amount exceeds the supported precision');
  }
  return minorUnits;
}

export function fromMinorUnits(amount: number): number {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError('Minor-unit amount must be a safe integer');
  }
  return amount / MINOR_UNITS_PER_MAJOR_UNIT;
}

export function roundMoney(amount: number): number {
  return fromMinorUnits(toMinorUnits(amount));
}

export function sumMoney(amounts: ReadonlyArray<number>): number {
  const total = amounts.reduce((sum, amount) => sum + toMinorUnits(amount), 0);
  return fromMinorUnits(total);
}

export function multiplyMoney(unitAmount: number, quantity: number): number {
  if (!Number.isFinite(quantity)) {
    throw new RangeError('Money quantity must be finite');
  }
  return roundMoney(unitAmount * quantity);
}
