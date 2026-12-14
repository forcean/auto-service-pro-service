import { Inject, Injectable } from '@nestjs/common';

import { EUserRole } from 'src/common/dto/roles.enum';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { DailyClosingRepository } from 'src/repository/daily-closing/daily-closing.repository';
import { OperationsRepository } from 'src/repository/operations/operations.repository';
import { AuthUser } from 'src/types/user.type';
import { CloseDailyDto } from '../dtos/operations.dto';

@Injectable()
export class OperationsService {
  constructor(
    @Inject(OperationsRepository)
    private readonly operationsRepository: OperationsRepository,
    @Inject(DailyClosingRepository)
    private readonly dailyClosingRepository: DailyClosingRepository,
  ) {}

  async getDailyReport(date: string) {
    const range = this.getBangkokRange(date);
    const [report, closing] = await Promise.all([
      this.operationsRepository.getDailyReport(range.from, range.to),
      this.dailyClosingRepository.findByBusinessDate(date),
    ]);
    return { businessDate: date, ...report, closing: closing ?? null };
  }

  async getHomeDashboard(user: AuthUser) {
    const businessDate = this.getBangkokBusinessDate();
    const range = this.getBangkokRange(businessDate);
    return this.operationsRepository.getHomeDashboard(
      range.from,
      range.to,
      businessDate,
      user,
    );
  }

  async getManagementOverview(date: string, user: AuthUser) {
    this.ensureLeadership(user);
    const range = this.getBangkokRange(date);
    const [daily, dashboard, workload, blockedReasons] = await Promise.all([
      this.getDailyReport(date),
      this.operationsRepository.getHomeDashboard(
        range.from,
        range.to,
        date,
        user,
      ),
      this.operationsRepository.getActiveTechnicianWorkload(),
      this.operationsRepository.getBlockedTaskReasonSummary(),
    ]);
    return {
      businessDate: date,
      financial: daily,
      operational: dashboard.shared,
      activities: dashboard.activities,
      technicianWorkload: workload.map((row) => ({
        ...row,
        estimatedMinutes: Math.round(row.estimatedMinutes),
      })),
      blockedReasons,
    };
  }

  async getManagementTrend(date: string, days: number, user: AuthUser) {
    this.ensureLeadership(user);
    if (![7, 30, 90].includes(days)) {
      throw new BusinessException(
        '4001',
        'Trend period must be 7, 30, or 90 days',
      );
    }

    const range = this.getBangkokRange(date);
    const from = new Date(
      range.from.getTime() - (days - 1) * 24 * 60 * 60 * 1000,
    );
    const report = await this.operationsRepository.getManagementTrend(
      from,
      range.to,
    );
    const appointments = new Map(
      report.appointments.map((row) => [row._id, row.count]),
    );
    const delivered = new Map(
      report.deliveredWorkOrders.map((row) => [row._id, row]),
    );
    const invoices = new Map(report.invoices.map((row) => [row._id, row]));
    const rows = Array.from({ length: days }, (_, index) => {
      const day = new Date(from.getTime() + index * 24 * 60 * 60 * 1000);
      const businessDate = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Bangkok',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(day);
      const deliveredRow = delivered.get(businessDate);
      const invoiceRow = invoices.get(businessDate);
      return {
        date: businessDate,
        scheduledAppointments: appointments.get(businessDate) ?? 0,
        deliveredWorkOrders: deliveredRow?.count ?? 0,
        sampleWorkOrderNos: deliveredRow?.workOrderNos ?? [],
        invoiceCount: invoiceRow?.count ?? 0,
        invoicedAmount: Math.round((invoiceRow?.total ?? 0) * 100) / 100,
      };
    });

    return {
      startDate: rows[0]?.date ?? date,
      endDate: date,
      days,
      rows,
    };
  }

  async closeDaily(dto: CloseDailyDto, user: AuthUser) {
    this.ensureManager(user);
    const existing = await this.dailyClosingRepository.findByBusinessDate(
      dto.date,
    );
    if (existing) {
      throw new BusinessException(
        '4090',
        'This business date has already been closed',
      );
    }

    const range = this.getBangkokRange(dto.date);
    const report = await this.operationsRepository.getDailyReport(
      range.from,
      range.to,
    );
    const expectedCash =
      dto.openingCash +
      report.cashDrawer.cashPayments -
      report.cashDrawer.cashRefunds;
    const closing = await this.dailyClosingRepository.create(
      {
        businessDate: dto.date,
        openingCash: dto.openingCash,
        cashPayments: report.cashDrawer.cashPayments,
        cashRefunds: report.cashDrawer.cashRefunds,
        expectedCash,
        declaredCash: dto.declaredCash,
        variance: dto.declaredCash - expectedCash,
        unclassifiedRefunds: report.cashDrawer.unclassifiedRefunds,
        note: dto.note?.trim() || undefined,
      },
      user,
    );
    return {
      closing,
      unclassifiedRefunds: report.cashDrawer.unclassifiedRefunds,
    };
  }

  ensureManager(user: AuthUser) {
    if (
      ![
        EUserRole.SystemOwner,
        EUserRole.Admin,
        EUserRole.Manager,
        EUserRole.Accountant,
      ].includes(user.role as EUserRole)
    ) {
      throw new BusinessException(
        '4030',
        'Manager or accountant access is required',
      );
    }
  }

  ensureLeadership(user: AuthUser) {
    if (
      ![EUserRole.SystemOwner, EUserRole.Admin, EUserRole.Manager].includes(
        user.role as EUserRole,
      )
    ) {
      throw new BusinessException(
        '4030',
        'System owner, admin, or manager access is required',
      );
    }
  }

  private getBangkokBusinessDate() {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const getPart = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((part) => part.type === type)?.value ?? '';
    return `${getPart('year')}-${getPart('month')}-${getPart('day')}`;
  }

  private getBangkokRange(date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BusinessException('4001', 'Date must be YYYY-MM-DD');
    }
    const from = new Date(`${date}T00:00:00.000+07:00`);
    if (Number.isNaN(from.getTime()))
      throw new BusinessException('4001', 'Invalid business date');
    const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
    return { from, to };
  }
}
