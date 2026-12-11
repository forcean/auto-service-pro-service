import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ConnectionStates, type Connection } from 'mongoose';
import { Public } from 'src/common/auth/public.decorator';

/**
 * Probes for the load balancer and orchestrator (F-051). Public, and they
 * reveal nothing beyond up/down.
 */
@Public()
@Controller('health')
export class HealthController {
  constructor(
    @InjectConnection('autoservice') private readonly connection: Connection,
  ) {}

  /** Liveness: the process answers. */
  @Get()
  @HttpCode(HttpStatus.OK)
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /** Readiness: the database answers too. 503 while it does not. */
  @Get('ready')
  @HttpCode(HttpStatus.OK)
  async ready(): Promise<{ status: 'ok' }> {
    const db = this.connection.db;
    const isConnected =
      this.connection.readyState === ConnectionStates.connected;
    if (!db || !isConnected) throw this.notReady();
    try {
      await db.admin().command({ ping: 1 });
    } catch {
      throw this.notReady();
    }
    return { status: 'ok' };
  }

  private notReady(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      resultCode: '5030',
      developerMessage: 'Database is not reachable',
    });
  }
}
