export const WARRANTY_PERIOD_DAYS_OPTIONS = [30, 60, 90] as const;
export type WarrantyPeriodDays = (typeof WARRANTY_PERIOD_DAYS_OPTIONS)[number];
export const DEFAULT_WARRANTY_PERIOD_DAYS: WarrantyPeriodDays = 90;
