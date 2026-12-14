import {
  fromMinorUnits,
  multiplyMoney,
  roundMoney,
  sumMoney,
  toMinorUnits,
} from 'src/common/utils/money.util';

describe('money utilities', () => {
  it('uses integer minor units when adding decimal amounts', () => {
    expect(sumMoney([0.1, 0.2])).toBe(0.3);
    expect(toMinorUnits(0.1) + toMinorUnits(0.2)).toBe(30);
  });

  it('rounds positive and negative half-cent values away from zero', () => {
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(-1.005)).toBe(-1.01);
  });

  it('converts between major and minor units', () => {
    expect(toMinorUnits(123.45)).toBe(12345);
    expect(fromMinorUnits(12345)).toBe(123.45);
    expect(multiplyMoney(14.99, 3)).toBe(44.97);
  });

  it('rejects non-finite or unsafe amounts', () => {
    expect(() => toMinorUnits(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => toMinorUnits(Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
    expect(() => fromMinorUnits(1.5)).toThrow(RangeError);
  });
});
