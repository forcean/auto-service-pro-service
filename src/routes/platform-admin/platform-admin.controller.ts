import { Controller, Get, Query, Req, UseInterceptors } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import type { Request } from 'express';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { ResponseInterceptor } from 'src/common/response/response.interceptor';
import {
  ResponseMessage,
  ResponseResultCode,
} from 'src/common/response/response.decorator';
import { AuditLogService } from 'src/common/audit/audit-log.service';
import { AuditLogQueryDto } from './dtos/audit-log.dto';
import { EUserRole } from 'src/common/dto/roles.enum';

@Controller('platform')
@UseInterceptors(ResponseInterceptor)
@ResponseResultCode('2000')
export class PlatformAdminController {
  constructor(
    @InjectConnection('autoservice') private readonly connection: Connection,
    private readonly auditLogService: AuditLogService,
  ) {}

  @Get('status')
  @ResponseMessage('Platform status loaded')
  async status(@Req() req: Request) {
    this.ensureSystemOwner(req);
    const checkedAt = new Date();
    const startedAt = Date.now();
    let databaseConnection: 'CONNECTED' | 'DISCONNECTED' = 'DISCONNECTED';
    let databaseLatencyMs: number | null = null;

    if (this.connection.readyState === 1 && this.connection.db) {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const ping = this.connection.db
          .admin()
          .command({ ping: 1 }, { timeoutMS: 2000 });
        await Promise.race([
          ping,
          new Promise<never>((_, reject) => {
            timeout = setTimeout(
              () => reject(new Error('MongoDB health check timed out')),
              2000,
            );
          }),
        ]);
        databaseConnection = 'CONNECTED';
        databaseLatencyMs = Date.now() - startedAt;
      } catch {
        databaseConnection = 'DISCONNECTED';
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    }

    const memory = process.memoryUsage();
    return {
      api: 'UP',
      overallStatus:
        databaseConnection === 'CONNECTED' ? 'HEALTHY' : 'DEGRADED',
      databaseConnection,
      databaseLatencyMs,
      uptimeSeconds: Math.floor(process.uptime()),
      memoryUsageMb: {
        heapUsed: Math.round(memory.heapUsed / 1024 / 1024),
        heapTotal: Math.round(memory.heapTotal / 1024 / 1024),
        residentSet: Math.round(memory.rss / 1024 / 1024),
      },
      checkedAt,
    };
  }

  @Get('audit-logs')
  @ResponseMessage('Platform audit log loaded')
  auditLogs(@Req() req: Request, @Query() query: AuditLogQueryDto) {
    this.ensureSystemOwner(req);
    return this.auditLogService.list(req.authUser!, query);
  }

  @Get('overview')
  @ResponseMessage('Platform usage overview loaded')
  async overview(@Req() req: Request) {
    this.ensureSystemOwner(req);

    const now = new Date();
    const last30Days = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const users = this.connection.collection('users');
    const [
      totalUsers,
      activeUsers,
      recentlyActiveUsers,
      roleCounts,
      customers,
      vehicles,
      products,
      workOrders,
      appointments,
      invoices,
      recentWorkOrders,
      recentAppointments,
      recentInvoices,
    ] = await Promise.all([
      users.countDocuments({}),
      users.countDocuments({ activeFlag: true }),
      users.countDocuments({
        activeFlag: true,
        lastAccessDt: { $gte: last30Days },
      }),
      users
        .aggregate<{
          _id: string;
          count: number;
        }>([
          { $match: { activeFlag: true } },
          { $group: { _id: '$role', count: { $sum: 1 } } },
        ])
        .toArray(),
      this.connection.collection('customers').countDocuments({}),
      this.connection
        .collection('customersVehicle')
        .countDocuments({ isDeleted: { $ne: true } }),
      this.connection
        .collection('products')
        .countDocuments({ isDeleted: { $ne: true }, status: 'active' }),
      this.connection
        .collection('work_orders')
        .countDocuments({ isDeleted: { $ne: true } }),
      this.connection.collection('appointments').countDocuments({}),
      this.connection
        .collection('invoices')
        .countDocuments({ isDeleted: { $ne: true } }),
      this.connection.collection('work_orders').countDocuments({
        isDeleted: { $ne: true },
        createdAt: { $gte: last30Days },
      }),
      this.connection
        .collection('appointments')
        .countDocuments({ createdAt: { $gte: last30Days } }),
      this.connection.collection('invoices').countDocuments({
        isDeleted: { $ne: true },
        createdAt: { $gte: last30Days },
      }),
    ]);

    return {
      generatedAt: now,
      users: {
        total: totalUsers,
        active: activeUsers,
        recentlyActive: recentlyActiveUsers,
        byRole: roleCounts.reduce<Record<string, number>>(
          (result, { _id, count }) => {
            result[_id] = count;
            return result;
          },
          {},
        ),
      },
      records: {
        customers,
        vehicles,
        products,
        workOrders,
        appointments,
        invoices,
      },
      activityLast30Days: {
        appointments: recentAppointments,
        workOrders: recentWorkOrders,
        invoices: recentInvoices,
      },
    };
  }

  private ensureSystemOwner(req: Request): void {
    if (req.authUser?.role !== EUserRole.SystemOwner) {
      throw new BusinessException('4030', 'System owner role is required');
    }
  }
}
