export function calculateMovingAverageCost(
  existingQuantity: number,
  existingCost: number,
  receivedQuantity: number,
  receivedCost: number,
): number {
  const totalQuantity = existingQuantity + receivedQuantity;
  if (
    totalQuantity <= 0 ||
    [existingQuantity, existingCost, receivedQuantity, receivedCost].some(
      (value) => !Number.isFinite(value) || value < 0,
    )
  ) {
    throw new Error('Invalid stock cost calculation');
  }
  const value =
    existingQuantity * existingCost + receivedQuantity * receivedCost;
  return Math.round((value / totalQuantity) * 1_000_000) / 1_000_000;
}
