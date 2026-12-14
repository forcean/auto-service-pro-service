import { calculateMovingAverageCost } from 'src/routes/stock-management/utils/moving-average.util';

describe('moving average stock cost', () => {
  it('weights the prior quantity and the new purchase cost', () => {
    expect(calculateMovingAverageCost(10, 50, 5, 80)).toBe(60);
  });

  it('uses the first receipt cost when there is no prior stock', () => {
    expect(calculateMovingAverageCost(0, 0, 3, 125.5)).toBe(125.5);
  });

  it('rejects a negative or non-finite quantity', () => {
    expect(() => calculateMovingAverageCost(10, 50, -1, 80)).toThrow();
    expect(() => calculateMovingAverageCost(10, NaN, 1, 80)).toThrow();
  });
});
