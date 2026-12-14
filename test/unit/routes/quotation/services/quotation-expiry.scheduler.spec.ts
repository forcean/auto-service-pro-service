import { Logger } from '@nestjs/common';
import {
  QUOTATION_EXPIRY_INTERVAL_MS,
  QuotationExpiryScheduler,
} from 'src/routes/quotation/services/quotation-expiry.scheduler';
import { QuotationService } from 'src/routes/quotation/services/quotation.service';

describe('QuotationExpiryScheduler', () => {
  let expireQuotation: jest.Mock;
  let scheduler: QuotationExpiryScheduler;
  let logError: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    logError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    expireQuotation = jest.fn().mockResolvedValue({ modifiedCount: 0 });
    scheduler = new QuotationExpiryScheduler({
      expireQuotation,
    } as unknown as QuotationService);
  });

  afterEach(() => {
    scheduler.onApplicationShutdown();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('expires overdue quotations at startup and then on every interval', async () => {
    scheduler.onApplicationBootstrap();
    await Promise.resolve();
    expect(expireQuotation).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(QUOTATION_EXPIRY_INTERVAL_MS);
    expect(expireQuotation).toHaveBeenCalledTimes(2);
  });

  it('stops after shutdown', async () => {
    scheduler.onApplicationBootstrap();
    scheduler.onApplicationShutdown();

    await jest.advanceTimersByTimeAsync(QUOTATION_EXPIRY_INTERVAL_MS * 3);
    expect(expireQuotation).toHaveBeenCalledTimes(1);
  });

  it('does not start a pass while one is still running', async () => {
    let finish!: (value: { modifiedCount: number }) => void;
    expireQuotation.mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve)),
    );

    const first = scheduler.run();
    await scheduler.run();
    finish({ modifiedCount: 2 });
    await first;

    expect(expireQuotation).toHaveBeenCalledTimes(1);
  });

  it('logs a failure and keeps running', async () => {
    expireQuotation.mockRejectedValueOnce(new Error('db down'));

    await expect(scheduler.run()).resolves.toBeUndefined();
    expect(logError).toHaveBeenCalled();

    await scheduler.run();
    expect(expireQuotation).toHaveBeenCalledTimes(2);
  });
});
