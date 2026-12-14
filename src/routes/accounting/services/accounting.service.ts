import { Inject, Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { ClientSession, Types } from 'mongoose';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { roundMoney, toMinorUnits } from 'src/common/utils/money.util';
import { DocumentNoService } from 'src/common/services/document-no.service';
import { EDocumentType } from 'src/common/enums/document-type.enum';
import { AccountingRepository } from 'src/repository/accounting/accounting.repository';
import {
  AccountEntity,
  ExpenseVoucherEntity,
  JournalEntryEntity,
  JournalLine,
} from 'src/repository/accounting/accounting.schema';
import { StocksRepository } from 'src/repository/stock/stock.repository';
import { StockMovementRepository } from 'src/repository/stock-movement/stock-movement.repository';
import {
  EStockMovementType,
  EStockReferenceType,
} from 'src/routes/stock-management/enums/stock.enum';
import { AuthUser } from 'src/types/user.type';
import { EPaymentMethod } from '../../billing/enums/billing.enum';
import { DEFAULT_ACCOUNTS } from '../constants/accounting.constants';
import {
  ActivateAccountingDto,
  CreateAccountDto,
  CreateExpenseVoucherDto,
  CreateJournalDto,
  ExpenseApprovalDto,
  PayExpenseDto,
  RejectExpenseDto,
  TaxInvoiceProfileDto,
} from '../dtos/accounting.dto';
import { EUserRole } from 'src/common/dto/roles.enum';

const EXPENSE_APPROVER_ROLES: ReadonlySet<EUserRole> = new Set([
  EUserRole.Manager,
  EUserRole.Admin,
  EUserRole.SystemOwner,
]);
const ACCOUNTING_ROLES: ReadonlySet<EUserRole> = new Set([
  EUserRole.Accountant,
  EUserRole.Admin,
  EUserRole.Manager,
  EUserRole.SystemOwner,
]);

type Balance = {
  code: string;
  name: string;
  type: AccountEntity['type'];
  debit: number;
  credit: number;
  balance: number;
};

@Injectable()
export class AccountingService {
  constructor(
    @Inject(AccountingRepository)
    private readonly repository: AccountingRepository,
    @Optional()
    @Inject(StocksRepository)
    private readonly stocks?: StocksRepository,
    @Optional()
    @Inject(StockMovementRepository)
    private readonly stockMovements?: StockMovementRepository,
    @Optional()
    @Inject(DocumentNoService)
    private readonly documentNo?: DocumentNoService,
  ) {}

  async settings(user: AuthUser) {
    this.requireAccountant(user);
    return this.repository.getSettings();
  }

  async taxInvoiceProfile(user: AuthUser) {
    this.requireAccountant(user);
    return this.repository.getTaxInvoiceProfile();
  }

  getTaxInvoiceProfileForDocument() {
    return this.repository.getTaxInvoiceProfile();
  }

  async saveTaxInvoiceProfile(dto: TaxInvoiceProfileDto, user: AuthUser) {
    this.requireWriteAccountant(user);
    return this.repository.saveTaxInvoiceProfile(
      {
        sellerName: dto.sellerName.trim(),
        taxId: dto.taxId.trim(),
        branchNo: dto.branchNo.trim(),
        address: dto.address.trim(),
        phone: dto.phone?.trim() || undefined,
      },
      user.publicId,
    );
  }

  async expenses(
    user: AuthUser,
    query: {
      approvalStatus?: ExpenseVoucherEntity['approvalStatus'];
      paymentStatus?: ExpenseVoucherEntity['paymentStatus'];
    },
  ) {
    this.requireAccountant(user);
    return this.repository.listExpenseVouchers(query);
  }

  async createExpense(dto: CreateExpenseVoucherDto, user: AuthUser) {
    this.requireWriteAccountant(user);
    const replay = await this.repository.findExpenseByIdempotencyKey(
      dto.idempotencyKey,
    );
    if (replay) {
      this.assertExpenseCreationReplayMatches(replay, dto, user);
      return replay;
    }
    this.getDocumentNoService();
    const settings = await this.repository.getSettings();
    const expenseDate = new Date(dto.expenseDate);
    if (
      !settings ||
      expenseDate < settings.startAt ||
      this.bangkokDate(expenseDate) > this.bangkokDate(new Date())
    ) {
      throw new BusinessException(
        '4001',
        'Expense date must be within the active accounting period and not in the future',
      );
    }
    if (
      (await this.repository.getPeriod(this.periodFor(expenseDate)))?.closed
    ) {
      throw new BusinessException(
        '4001',
        'Expense date belongs to a closed accounting period',
      );
    }
    const [expenseAccount] = await this.repository.findAccounts([
      dto.expenseAccountCode,
    ]);
    if (!expenseAccount || expenseAccount.type !== 'EXPENSE') {
      throw new BusinessException('4001', 'Choose an active expense account');
    }
    const amountBeforeVat = this.round(dto.amountBeforeVat);
    const includeVat = dto.includeVat ?? true;
    const taxExemptReason = dto.taxExemptReason?.trim();
    if (!includeVat && !taxExemptReason) {
      throw new BusinessException(
        '4001',
        'A reason is required when an expense is VAT-exempt',
      );
    }
    const vatAmount = includeVat ? this.round(amountBeforeVat * 0.07) : 0;
    try {
      const expense = await this.repository.createExpenseVoucher({
        expenseNo: await this.getDocumentNoService().generate(
          EDocumentType.EXPENSE,
        ),
        idempotencyKey: dto.idempotencyKey,
        expenseDate,
        description: dto.description.trim(),
        payeeName: dto.payeeName.trim(),
        expenseAccountCode: expenseAccount.code,
        supplierInvoiceNo: dto.supplierInvoiceNo?.trim() || undefined,
        supportingDocumentRef: dto.supportingDocumentRef?.trim() || undefined,
        amountBeforeVat,
        includeVat,
        taxPercent: 7,
        vatAmount,
        taxExemptReason: includeVat ? undefined : taxExemptReason,
        netAmount: this.round(amountBeforeVat + vatAmount),
        approvalStatus: 'PENDING',
        paymentStatus: 'UNPAID',
        paidAmount: 0,
        payments: [],
        createdBy: user.publicId,
      });
      return expense.toObject();
    } catch (error: unknown) {
      if (this.isDuplicateKey(error)) {
        const existing = await this.repository.findExpenseByIdempotencyKey(
          dto.idempotencyKey,
        );
        if (existing) {
          this.assertExpenseCreationReplayMatches(existing, dto, user);
          return existing;
        }
      }
      throw error;
    }
  }

  async approveExpense(id: string, dto: ExpenseApprovalDto, user: AuthUser) {
    this.requireExpenseId(id);
    this.requireExpenseApprover(user);
    const session = await this.repository.startSession();
    try {
      let result: unknown;
      await session.withTransaction(async () => {
        if (!(await this.repository.getSettings(session))) {
          throw new BusinessException(
            '4001',
            'Activate accounting before approving expenses',
          );
        }
        const expense = await this.repository.findExpenseVoucher(id, session);
        if (!expense || expense.approvalStatus !== 'PENDING') {
          throw new BusinessException(
            '4090',
            'Expense is no longer awaiting approval',
          );
        }
        if (expense.createdBy === user.publicId) {
          throw new BusinessException(
            '4030',
            'The expense creator cannot approve their own expense',
          );
        }
        const approved = await this.repository.approveExpenseVoucher(
          id,
          user.publicId,
          dto.note?.trim(),
          session,
        );
        if (!approved)
          throw new BusinessException(
            '4090',
            'Expense changed; refresh and retry',
          );
        await this.postSource(
          {
            date: expense.expenseDate,
            description: `Expense ${expense.expenseNo}: ${expense.description}`,
            sourceType: 'EXPENSE',
            sourceId: expense.expenseNo,
            createdBy: user.publicId,
            lines: [
              {
                accountCode: expense.expenseAccountCode,
                debit: expense.amountBeforeVat,
                credit: 0,
              },
              ...(expense.vatAmount > 0
                ? [{ accountCode: '1180', debit: expense.vatAmount, credit: 0 }]
                : []),
              { accountCode: '2100', debit: 0, credit: expense.netAmount },
            ],
          },
          session,
        );
        result = approved;
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  async rejectExpense(id: string, dto: RejectExpenseDto, user: AuthUser) {
    this.requireExpenseId(id);
    this.requireExpenseApprover(user);
    const expense = await this.repository.findExpenseVoucher(id);
    if (!expense || expense.approvalStatus !== 'PENDING') {
      throw new BusinessException(
        '4090',
        'Expense is no longer awaiting approval',
      );
    }
    if (expense.createdBy === user.publicId) {
      throw new BusinessException(
        '4030',
        'The expense creator cannot reject their own expense',
      );
    }
    const rejected = await this.repository.rejectExpenseVoucher(
      id,
      user.publicId,
      dto.reason.trim(),
    );
    if (!rejected)
      throw new BusinessException('4090', 'Expense changed; refresh and retry');
    return rejected;
  }

  async payExpense(id: string, dto: PayExpenseDto, user: AuthUser) {
    this.requireExpenseId(id);
    this.requireWriteAccountant(user);
    const replay = await this.repository.findExpenseByPaymentIdempotencyKey(
      dto.idempotencyKey,
    );
    if (replay) {
      this.assertExpensePaymentReplayMatches(replay, id, dto);
      return replay;
    }
    this.getDocumentNoService();
    const session = await this.repository.startSession();
    try {
      let result: unknown;
      await session.withTransaction(async () => {
        if (!(await this.repository.getSettings(session))) {
          throw new BusinessException(
            '4001',
            'Activate accounting before paying expenses',
          );
        }
        const expense = await this.repository.findExpenseVoucher(id, session);
        if (!expense || expense.approvalStatus !== 'APPROVED') {
          throw new BusinessException(
            '4001',
            'Expense must be approved before payment',
          );
        }
        const nextPaid = this.round(expense.paidAmount + dto.amount);
        if (dto.amount > expense.netAmount - expense.paidAmount + 0.005) {
          throw new BusinessException(
            '4001',
            'Payment exceeds the outstanding expense balance',
          );
        }
        const paymentNo = await this.getDocumentNoService().generate(
          EDocumentType.PAYMENT_VOUCHER,
        );
        const payment = {
          paymentNo,
          idempotencyKey: dto.idempotencyKey,
          amount: this.round(dto.amount),
          method: dto.method,
          reference: dto.reference?.trim() || undefined,
          paidBy: user.publicId,
          paidAt: new Date(),
        };
        const updated = await this.repository.addExpensePayment(
          id,
          payment,
          nextPaid,
          nextPaid >= expense.netAmount - 0.005 ? 'PAID' : 'PARTIALLY_PAID',
          session,
        );
        if (!updated)
          throw new BusinessException(
            '4090',
            'Expense balance changed; refresh and retry',
          );
        await this.postSource(
          {
            date: payment.paidAt,
            description: `Payment ${paymentNo} for expense ${expense.expenseNo}`,
            sourceType: 'EXPENSE_PAYMENT',
            sourceId: paymentNo,
            createdBy: user.publicId,
            lines: [
              { accountCode: '2100', debit: payment.amount, credit: 0 },
              {
                accountCode:
                  dto.method === EPaymentMethod.CASH ? '1000' : '1100',
                debit: 0,
                credit: payment.amount,
              },
            ],
          },
          session,
        );
        result = updated;
      });
      return result;
    } catch (error: unknown) {
      if (this.isDuplicateKey(error)) {
        const existing =
          await this.repository.findExpenseByPaymentIdempotencyKey(
            dto.idempotencyKey,
          );
        if (existing) {
          this.assertExpensePaymentReplayMatches(existing, id, dto);
          return existing;
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async isActive(session?: ClientSession): Promise<boolean> {
    return Boolean(await this.repository.getSettings(session));
  }

  async openingStock(user: AuthUser) {
    this.requireWriteAccountant(user);
    if (await this.repository.getSettings()) {
      throw new BusinessException(
        '4090',
        'Accounting ledger is already active',
      );
    }
    if (!this.stocks)
      throw new BusinessException(
        '5002',
        'Stock accounting service is unavailable',
      );
    return this.stocks.listForAccounting();
  }

  async inventoryReconciliation(user: AuthUser) {
    this.requireAccountant(user);
    if (!(await this.repository.getSettings())) {
      throw new BusinessException(
        '4001',
        'Activate accounting before inventory reconciliation',
      );
    }
    if (!this.stocks)
      throw new BusinessException(
        '5002',
        'Stock accounting service is unavailable',
      );
    const [balances, inventory] = await Promise.all([
      this.balances(undefined, new Date()),
      this.stocks.getInventoryValuation(),
    ]);
    const inventoryAccount = balances.find((line) => line.code === '1300');
    const ledgerValue = inventoryAccount?.balance ?? 0;
    const variance = this.round(inventory.value - ledgerValue);
    return {
      asOf: new Date(),
      stockValue: this.round(inventory.value),
      ledgerValue: this.round(ledgerValue),
      variance,
      itemCount: inventory.itemCount,
      balanced: Math.abs(variance) < 0.01,
    };
  }

  async activate(dto: ActivateAccountingDto, user: AuthUser) {
    this.requireWriteAccountant(user);
    const lines = dto.openingLines ?? [];
    const openingStockLines = dto.openingStockLines ?? [];
    if (lines.length) this.validateLines(lines);
    const session = await this.repository.startSession();
    try {
      let result: unknown;
      await session.withTransaction(async () => {
        if (await this.repository.getSettings(session)) {
          throw new BusinessException(
            '4090',
            'Accounting ledger is already active',
          );
        }
        const currentStock = this.stocks
          ? await this.stocks.listForAccounting(session)
          : [];
        const currentByProduct = new Map(
          currentStock.map((item) => [item.productId, item]),
        );
        const submittedIds = new Set(
          openingStockLines.map((item) => item.productId),
        );
        if (
          submittedIds.size !== openingStockLines.length ||
          submittedIds.size !== currentByProduct.size ||
          [...currentByProduct.keys()].some(
            (productId) => !submittedIds.has(productId),
          )
        ) {
          throw new BusinessException(
            '4001',
            'Opening stock must include each current stock item exactly once',
          );
        }
        let openingStockValue = 0;
        for (const item of openingStockLines) {
          const current = currentByProduct.get(item.productId);
          if (!current || item.quantity < current.reserved) {
            throw new BusinessException(
              '4001',
              'Opening quantity cannot be lower than reserved stock',
            );
          }
          if (item.quantity > 0 && item.averageCost <= 0) {
            throw new BusinessException(
              '4001',
              'Opening stock with quantity must have a positive unit cost',
            );
          }
          openingStockValue += item.quantity * item.averageCost;
        }
        openingStockValue = this.round(openingStockValue);
        const inventoryOpening = this.round(
          lines
            .filter((line) => line.accountCode === '1300')
            .reduce((sum, line) => sum + line.debit - line.credit, 0),
        );
        if (Math.abs(openingStockValue - inventoryOpening) >= 0.01) {
          throw new BusinessException(
            '4001',
            'Opening inventory value must match account 1300',
          );
        }
        if (
          openingStockLines.length &&
          (!this.stocks || !this.stockMovements)
        ) {
          throw new BusinessException(
            '5002',
            'Stock accounting service is unavailable',
          );
        }
        const startAt = new Date();
        result = await this.repository.activate(
          startAt,
          user.publicId,
          session,
        );
        for (const item of openingStockLines) {
          const current = currentByProduct.get(item.productId)!;
          const updated = await this.stocks!.setOpeningBalance(
            item.productId,
            item.quantity,
            item.averageCost,
            session,
          );
          if (updated.matchedCount !== 1) {
            throw new BusinessException(
              '4001',
              'Opening stock item could not be updated',
            );
          }
          await this.stockMovements!.createStockMovement(
            {
              productId: item.productId,
              sku: current.sku,
              movementType: EStockMovementType.ADJUST,
              quantity: Math.abs(item.quantity - current.quantity),
              beforeQty: current.quantity,
              afterQty: item.quantity,
              referenceType: EStockReferenceType.INITIAL_STOCK,
              referenceId: 'OPENING',
              remark: `Opening balance at ${startAt.toISOString()}`,
            },
            user,
            session,
          );
        }
        if (lines.length) {
          await this.postSource(
            {
              date: startAt,
              description: 'Opening balances',
              sourceType: 'OPENING',
              sourceId: 'OPENING',
              createdBy: user.publicId,
              lines,
            },
            session,
          );
        }
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  async accounts(user: AuthUser) {
    this.requireAccountant(user);
    await this.repository.ensureDefaultAccounts(DEFAULT_ACCOUNTS);
    return this.repository.listAccounts();
  }

  async createAccount(dto: CreateAccountDto, user: AuthUser) {
    this.requireWriteAccountant(user);
    await this.repository.ensureDefaultAccounts(DEFAULT_ACCOUNTS);
    try {
      return await this.repository.createAccount({
        code: dto.code,
        name: dto.name.trim(),
        type: dto.type,
        active: true,
        system: false,
      });
    } catch (error: unknown) {
      if (this.isDuplicateKey(error)) {
        throw new BusinessException('4090', 'Account code already exists');
      }
      throw error;
    }
  }

  async postManual(dto: CreateJournalDto, user: AuthUser) {
    this.requireWriteAccountant(user);
    const settings = await this.repository.getSettings();
    if (!settings || dto.date < this.bangkokDate(settings.startAt)) {
      throw new BusinessException(
        '4001',
        'Journal date is before accounting activation',
      );
    }
    if (dto.date > this.bangkokDate(new Date())) {
      throw new BusinessException(
        '4001',
        'Journal date cannot be in the future',
      );
    }
    const date =
      dto.date === this.bangkokDate(settings.startAt)
        ? new Date()
        : new Date(`${dto.date}T12:00:00+07:00`);
    if (dto.idempotencyKey) {
      const existing = await this.repository.findByIdempotencyKey(
        dto.idempotencyKey,
      );
      if (existing) {
        this.assertManualReplayMatches(existing, dto, user);
        return existing;
      }
    }
    return this.postSource({
      date,
      description: dto.description.trim(),
      sourceType: 'MANUAL',
      sourceId: randomUUID(),
      idempotencyKey: dto.idempotencyKey,
      lines: dto.lines,
      createdBy: user.publicId,
    });
  }

  async postSource(
    entry: Omit<JournalEntryEntity, 'period'>,
    session?: ClientSession,
  ) {
    const ownSession = session ?? (await this.repository.startSession());
    const execute = async () => {
      const settings = await this.repository.getSettings(ownSession);
      if (!settings || new Date(entry.date) < settings.startAt) {
        return { skipped: true, reason: 'BEFORE_ACCOUNTING_START' };
      }
      const existing = await this.repository.findBySource(
        entry.sourceType,
        entry.sourceId,
        ownSession,
      );
      if (existing) return existing;
      const date = new Date(entry.date);
      if (!Number.isFinite(date.getTime())) {
        throw new BusinessException('4001', 'Invalid journal date');
      }
      const period = this.periodFor(date);
      this.validateLines(entry.lines);
      await this.repository.ensureDefaultAccounts(DEFAULT_ACCOUNTS);
      const codes = [...new Set(entry.lines.map((line) => line.accountCode))];
      const accounts = await this.repository.findAccounts(codes);
      if (accounts.length !== codes.length) {
        throw new BusinessException(
          '4001',
          'Journal contains an inactive or unknown account',
        );
      }
      const periodLock = await this.repository.lockOpenPeriod(
        period,
        ownSession,
      );
      if (periodLock.matchedCount !== 1) {
        throw new BusinessException('4001', 'Accounting period is closed');
      }
      return this.repository.post({ ...entry, date, period }, ownSession);
    };
    try {
      if (session) return await execute();
      let result: unknown;
      await ownSession.withTransaction(async () => {
        result = await execute();
      });
      return result;
    } catch (error: unknown) {
      if (!session && this.isDuplicateKey(error)) {
        if (entry.idempotencyKey) {
          const byIdempotencyKey = await this.repository.findByIdempotencyKey(
            entry.idempotencyKey,
          );
          if (byIdempotencyKey) return byIdempotencyKey;
        }
        const existing = await this.repository.findBySource(
          entry.sourceType,
          entry.sourceId,
        );
        if (existing) return existing;
      }
      throw error;
    } finally {
      if (!session) await ownSession.endSession();
    }
  }

  async reverseSource(
    sourceType: string,
    sourceId: string,
    date: Date,
    user: AuthUser,
    session?: ClientSession,
    sourceDate?: Date,
  ) {
    const original = await this.repository.findBySource(
      sourceType,
      sourceId,
      session,
    );
    if (!original) {
      const settings = await this.repository.getSettings(session);
      if (
        !settings ||
        (sourceDate && new Date(sourceDate) < settings.startAt)
      ) {
        return { skipped: true, reason: 'BEFORE_ACCOUNTING_START' };
      }
      throw new BusinessException('4040', 'Original journal entry not found');
    }
    return this.postSource(
      {
        date,
        description: `Reverse ${sourceType} ${sourceId}`,
        sourceType: 'REVERSAL',
        sourceId: `${sourceType}:${sourceId}`,
        reversesSourceId: sourceId,
        createdBy: user.publicId,
        lines: original.lines.map((line) => ({
          accountCode: line.accountCode,
          debit: line.credit,
          credit: line.debit,
          memo: line.memo,
        })),
      },
      session,
    );
  }

  async entries(user: AuthUser, period?: string) {
    this.requireAccountant(user);
    const dates = period ? this.bounds(period) : undefined;
    return this.repository.listEntries(dates?.start, dates?.end);
  }

  async periods(user: AuthUser) {
    this.requireAccountant(user);
    return this.repository.listPeriods();
  }

  async closePeriod(period: string, user: AuthUser) {
    this.requireWriteAccountant(user);
    if (!(await this.repository.getSettings())) {
      throw new BusinessException(
        '4001',
        'Activate accounting before closing a period',
      );
    }
    const { end } = this.bounds(period);
    const nowPeriod = this.periodFor(new Date());
    if (period >= nowPeriod) {
      throw new BusinessException(
        '4001',
        'Only a past accounting period can be closed',
      );
    }
    const session = await this.repository.startSession();
    try {
      let result: unknown;
      await session.withTransaction(async () => {
        const trial = await this.trialBalanceFor(end);
        const debit = trial.reduce((sum, line) => sum + line.debit, 0);
        const credit = trial.reduce((sum, line) => sum + line.credit, 0);
        if (Math.abs(debit - credit) > 0.01) {
          throw new BusinessException('4001', 'Trial balance is not balanced');
        }
        result = await this.repository.closePeriod(
          period,
          user.publicId,
          session,
        );
        if (!result)
          throw new BusinessException(
            '4090',
            'Accounting period is already closed or has no postings',
          );
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  async trialBalance(period: string, user: AuthUser) {
    this.requireAccountant(user);
    return this.trialBalanceFor(this.bounds(period).end);
  }

  async incomeStatement(period: string, user: AuthUser) {
    this.requireAccountant(user);
    const { start, end } = this.bounds(period);
    const balances = await this.balances(start, end);
    const income = balances.filter((line) => line.type === 'INCOME');
    const expenses = balances.filter((line) => line.type === 'EXPENSE');
    const revenue = this.round(
      income.reduce((sum, line) => sum + line.credit - line.debit, 0),
    );
    const expense = this.round(
      expenses.reduce((sum, line) => sum + line.debit - line.credit, 0),
    );
    return {
      period,
      income,
      expenses,
      revenue,
      expense,
      netIncome: this.round(revenue - expense),
    };
  }

  async balanceSheet(period: string, user: AuthUser) {
    this.requireAccountant(user);
    const { end } = this.bounds(period);
    const balances = await this.balances(undefined, end);
    const assets = balances.filter((line) => line.type === 'ASSET');
    const liabilities = balances.filter((line) => line.type === 'LIABILITY');
    const equity = balances.filter((line) => line.type === 'EQUITY');
    const revenue = balances
      .filter((line) => line.type === 'INCOME')
      .reduce((sum, line) => sum + line.credit - line.debit, 0);
    const expense = balances
      .filter((line) => line.type === 'EXPENSE')
      .reduce((sum, line) => sum + line.debit - line.credit, 0);
    const retainedEarnings = this.round(revenue - expense);
    const assetTotal = this.round(
      assets.reduce((sum, line) => sum + line.debit - line.credit, 0),
    );
    const liabilityTotal = this.round(
      liabilities.reduce((sum, line) => sum + line.credit - line.debit, 0),
    );
    const equityTotal = this.round(
      equity.reduce((sum, line) => sum + line.credit - line.debit, 0) +
        retainedEarnings,
    );
    return {
      period,
      assets,
      liabilities,
      equity,
      retainedEarnings,
      assetTotal,
      liabilityTotal,
      equityTotal,
      balanced: Math.abs(assetTotal - liabilityTotal - equityTotal) < 0.01,
    };
  }

  private async trialBalanceFor(end: Date) {
    const balances = await this.balances(undefined, end);
    return balances.map((line) => ({
      ...line,
      debit: line.balance > 0 ? line.balance : 0,
      credit: line.balance < 0 ? -line.balance : 0,
    }));
  }

  private async balances(from: Date | undefined, to: Date): Promise<Balance[]> {
    await this.repository.ensureDefaultAccounts(DEFAULT_ACCOUNTS);
    const [accounts, totals] = await Promise.all([
      this.repository.listAccounts(),
      this.repository.balances(from, to),
    ]);
    const totalsByCode = new Map(totals.map((row) => [row._id, row]));
    return accounts.map((account) => {
      const total = totalsByCode.get(account.code);
      const debit = this.round(total?.debit ?? 0);
      const credit = this.round(total?.credit ?? 0);
      return {
        code: account.code,
        name: account.name,
        type: account.type,
        debit,
        credit,
        balance: this.round(debit - credit),
      };
    });
  }

  private validateLines(lines: JournalLine[]): void {
    if (lines.length < 2)
      throw new BusinessException('4001', 'Journal needs at least two lines');
    let debit = 0;
    let credit = 0;
    for (const line of lines) {
      if (
        !Number.isFinite(line.debit) ||
        !Number.isFinite(line.credit) ||
        line.debit < 0 ||
        line.credit < 0 ||
        line.debit > 0 === line.credit > 0
      ) {
        throw new BusinessException(
          '4001',
          'Each journal line needs a debit or a credit',
        );
      }
      try {
        debit += toMinorUnits(line.debit);
        credit += toMinorUnits(line.credit);
      } catch {
        throw new BusinessException(
          '4001',
          'Journal amount exceeds the supported precision',
        );
      }
    }
    if (debit !== credit)
      throw new BusinessException(
        '4001',
        'Journal debit and credit must balance',
      );
  }

  private getDocumentNoService(): DocumentNoService {
    if (!this.documentNo)
      throw new BusinessException('5002', 'Document numbering is unavailable');
    return this.documentNo;
  }

  private requireExpenseId(id: string): void {
    if (!Types.ObjectId.isValid(id))
      throw new BusinessException('4001', 'Invalid expense identifier');
  }

  private requireExpenseApprover(user: AuthUser | undefined): void {
    if (!user || !EXPENSE_APPROVER_ROLES.has(user.role)) {
      throw new BusinessException('4030', 'Manager approval is required');
    }
  }

  private assertExpenseCreationReplayMatches(
    existing: Pick<
      ExpenseVoucherEntity,
      | 'createdBy'
      | 'expenseDate'
      | 'description'
      | 'payeeName'
      | 'expenseAccountCode'
      | 'supplierInvoiceNo'
      | 'supportingDocumentRef'
      | 'amountBeforeVat'
      | 'includeVat'
      | 'taxExemptReason'
    >,
    dto: CreateExpenseVoucherDto,
    user: AuthUser,
  ): void {
    const includeVat = dto.includeVat ?? true;
    const expectedExpenseDate = new Date(dto.expenseDate);
    if (
      existing.createdBy !== user.publicId ||
      new Date(existing.expenseDate).getTime() !==
        expectedExpenseDate.getTime() ||
      existing.description !== dto.description.trim() ||
      existing.payeeName !== dto.payeeName.trim() ||
      existing.expenseAccountCode !== dto.expenseAccountCode ||
      (existing.supplierInvoiceNo ?? undefined) !==
        (dto.supplierInvoiceNo?.trim() || undefined) ||
      (existing.supportingDocumentRef ?? undefined) !==
        (dto.supportingDocumentRef?.trim() || undefined) ||
      toMinorUnits(existing.amountBeforeVat) !==
        toMinorUnits(dto.amountBeforeVat) ||
      existing.includeVat !== includeVat ||
      (existing.taxExemptReason ?? undefined) !==
        (includeVat ? undefined : dto.taxExemptReason?.trim())
    ) {
      throw new BusinessException(
        '4090',
        'Idempotency key was already used for a different expense voucher',
      );
    }
  }

  private assertExpensePaymentReplayMatches(
    expense: any,
    expenseId: string,
    dto: PayExpenseDto,
  ): void {
    const payment = expense.payments?.find(
      (item: { idempotencyKey?: string }) =>
        item.idempotencyKey === dto.idempotencyKey,
    );
    if (
      String(expense._id) !== String(expenseId) ||
      !payment ||
      toMinorUnits(payment.amount) !== toMinorUnits(dto.amount) ||
      payment.method !== dto.method ||
      (payment.reference ?? undefined) !== (dto.reference?.trim() || undefined)
    ) {
      throw new BusinessException(
        '4090',
        'Idempotency key was already used for a different expense payment',
      );
    }
  }

  private requireAccountant(user: AuthUser | undefined): void {
    if (!user || !ACCOUNTING_ROLES.has(user.role)) {
      throw new BusinessException('4030', 'Accounting access is required');
    }
  }

  private requireWriteAccountant(user: AuthUser | undefined): void {
    if (user?.role !== EUserRole.Accountant) {
      throw new BusinessException('4030', 'Accountant role is required');
    }
  }

  private periodFor(date: Date): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
    }).format(date);
  }

  private bangkokDate(date: Date): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }

  private bounds(period: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      throw new BusinessException('4001', 'Invalid accounting period');
    }
    const [year, month] = period.split('-').map(Number);
    return {
      start: new Date(`${period}-01T00:00:00+07:00`),
      end: new Date(Date.UTC(year, month, 0, 17)),
    };
  }

  private round(amount: number): number {
    return roundMoney(amount);
  }
  private assertManualReplayMatches(
    existing: JournalEntryEntity,
    dto: CreateJournalDto,
    user: AuthUser,
  ): void {
    const matchesLines =
      existing.lines.length === dto.lines.length &&
      existing.lines.every((line, index) => {
        const requested = dto.lines[index];
        return (
          line.accountCode === requested.accountCode &&
          toMinorUnits(line.debit) === toMinorUnits(requested.debit) &&
          toMinorUnits(line.credit) === toMinorUnits(requested.credit) &&
          (line.memo ?? undefined) === (requested.memo ?? undefined)
        );
      });
    if (
      existing.sourceType !== 'MANUAL' ||
      existing.createdBy !== user.publicId ||
      this.bangkokDate(existing.date) !==
        this.bangkokDate(new Date(dto.date)) ||
      existing.description !== dto.description.trim() ||
      !matchesLines
    ) {
      throw new BusinessException(
        '4090',
        'Idempotency key was already used for a different journal entry',
      );
    }
  }
  private isDuplicateKey(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    );
  }
}
