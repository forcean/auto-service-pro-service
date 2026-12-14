import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { QuotationService } from './quotation.service';

export const QUOTATION_EXPIRY_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Marks quotations awaiting approval as EXPIRED once validUntil has passed,
 * at startup and every 15 minutes, so nobody has to call
 * PATCH /quotation/expire from an outside cron. Approval already refuses an
 * expired quotation; this keeps the stored status and the lists in step.
 * The update is idempotent, so several instances may run it at once.
 */
@Injectable()
export class QuotationExpiryScheduler
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(QuotationExpiryScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @Inject(QuotationService)
    private readonly quotationService: QuotationService,
  ) {}

  onApplicationBootstrap(): void {
    void this.run();
    this.timer = setInterval(
      () => void this.run(),
      QUOTATION_EXPIRY_INTERVAL_MS,
    );
    // Never keep the process alive just for this timer.
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass; a pass still running is not started again. Errors are logged, never thrown. */
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.quotationService.expireQuotation();
      if (result.modifiedCount > 0) {
        this.logger.log(`Expired ${result.modifiedCount} quotation(s)`);
      }
    } catch (error: unknown) {
      this.logger.error(
        `Quotation expiry failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    } finally {
      this.running = false;
    }
  }
}
