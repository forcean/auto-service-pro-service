import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';
import {
  AccountDocument,
  AccountEntity,
  AccountingPeriodDocument,
  AccountingPeriodEntity,
  JournalEntryDocument,
  JournalEntryEntity,
  AccountingSettingsDocument,
  AccountingSettingsEntity,
  TaxInvoiceProfileDocument,
  TaxInvoiceProfileEntity,
  ExpenseVoucherDocument,
  ExpenseVoucherEntity,
} from './accounting.schema';
import { Types } from 'mongoose';

@Injectable()
export class AccountingRepository {
  constructor(
    @InjectModel(AccountEntity.name, 'autoservice')
    private readonly accounts: Model<AccountDocument>,
    @InjectModel(JournalEntryEntity.name, 'autoservice')
    private readonly journals: Model<JournalEntryDocument>,
    @InjectModel(AccountingPeriodEntity.name, 'autoservice')
    private readonly periods: Model<AccountingPeriodDocument>,
    @InjectModel(AccountingSettingsEntity.name, 'autoservice')
    private readonly settings: Model<AccountingSettingsDocument>,
    @InjectModel(TaxInvoiceProfileEntity.name, 'autoservice')
    private readonly taxInvoiceProfiles: Model<TaxInvoiceProfileDocument>,
    @InjectModel(ExpenseVoucherEntity.name, 'autoservice')
    private readonly expenseVouchers: Model<ExpenseVoucherDocument>,
  ) {}

  startSession() {
    return this.journals.db.startSession();
  }

  getSettings(session?: ClientSession) {
    return this.settings
      .findOne({ key: 'DEFAULT' })
      .session(session ?? null)
      .lean();
  }

  async activate(startAt: Date, activatedBy: string, session: ClientSession) {
    const [settings] = await this.settings.create(
      [{ key: 'DEFAULT', startAt, activatedBy }],
      { session },
    );
    return settings.toObject();
  }

  getTaxInvoiceProfile() {
    return this.taxInvoiceProfiles.findOne({ key: 'DEFAULT' }).lean();
  }

  saveTaxInvoiceProfile(
    profile: Omit<TaxInvoiceProfileEntity, 'key' | 'updatedBy'>,
    updatedBy: string,
  ) {
    return this.taxInvoiceProfiles
      .findOneAndUpdate(
        { key: 'DEFAULT' },
        { $set: { ...profile, updatedBy }, $setOnInsert: { key: 'DEFAULT' } },
        { new: true, upsert: true, runValidators: true },
      )
      .lean();
  }

  findExpenseByIdempotencyKey(idempotencyKey: string) {
    return this.expenseVouchers.findOne({ idempotencyKey }).lean();
  }

  createExpenseVoucher(payload: Partial<ExpenseVoucherEntity>) {
    return this.expenseVouchers.create(payload);
  }

  listExpenseVouchers(
    query: {
      approvalStatus?: ExpenseVoucherEntity['approvalStatus'];
      paymentStatus?: ExpenseVoucherEntity['paymentStatus'];
    } = {},
  ) {
    return this.expenseVouchers
      .find(query)
      .sort({ expenseDate: -1, createdAt: -1 })
      .lean();
  }

  findExpenseVoucher(id: string, session?: ClientSession) {
    return this.expenseVouchers
      .findById(new Types.ObjectId(id))
      .session(session ?? null)
      .lean();
  }

  approveExpenseVoucher(
    id: string,
    approver: string,
    note?: string,
    session?: ClientSession,
  ) {
    return this.expenseVouchers
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(id),
          approvalStatus: 'PENDING',
          createdBy: { $ne: approver },
        },
        {
          $set: {
            approvalStatus: 'APPROVED',
            approvedBy: approver,
            approvedAt: new Date(),
            approvalNote: note,
          },
        },
        { new: true, session },
      )
      .lean();
  }

  rejectExpenseVoucher(
    id: string,
    approver: string,
    reason: string,
    session?: ClientSession,
  ) {
    return this.expenseVouchers
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(id),
          approvalStatus: 'PENDING',
          createdBy: { $ne: approver },
        },
        {
          $set: {
            approvalStatus: 'REJECTED',
            rejectedBy: approver,
            rejectedAt: new Date(),
            rejectionReason: reason,
          },
        },
        { new: true, session },
      )
      .lean();
  }

  findExpenseByPaymentIdempotencyKey(idempotencyKey: string) {
    return this.expenseVouchers
      .findOne({ 'payments.idempotencyKey': idempotencyKey })
      .lean();
  }

  addExpensePayment(
    id: string,
    payment: ExpenseVoucherEntity['payments'][number],
    paidAmount: number,
    paymentStatus: ExpenseVoucherEntity['paymentStatus'],
    session?: ClientSession,
  ) {
    return this.expenseVouchers
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(id),
          approvalStatus: 'APPROVED',
          paymentStatus: { $in: ['UNPAID', 'PARTIALLY_PAID'] },
          'payments.idempotencyKey': { $ne: payment.idempotencyKey },
          $expr: {
            $gte: [
              { $subtract: ['$netAmount', '$paidAmount'] },
              { $subtract: [payment.amount, 0.005] },
            ],
          },
        },
        {
          $inc: { paidAmount: payment.amount },
          $set: { paymentStatus },
          $push: { payments: payment },
        },
        { new: true, session },
      )
      .lean();
  }

  async ensureDefaultAccounts(accounts: AccountEntity[]) {
    await this.accounts.bulkWrite(
      accounts.map((account) => ({
        updateOne: {
          filter: { code: account.code },
          update: { $setOnInsert: account },
          upsert: true,
        },
      })),
    );
  }

  listAccounts() {
    return this.accounts.find({ active: true }).sort({ code: 1 }).lean();
  }
  findAccounts(codes: string[]) {
    return this.accounts.find({ code: { $in: codes }, active: true }).lean();
  }
  createAccount(account: AccountEntity) {
    return this.accounts.create(account);
  }

  async lockOpenPeriod(period: string, session: ClientSession) {
    await this.periods.updateOne(
      { period },
      { $setOnInsert: { period, closed: false, postingSequence: 0 } },
      { upsert: true, session },
    );
    return this.periods.updateOne(
      { period, closed: false },
      { $inc: { postingSequence: 1 } },
      { session },
    );
  }

  async post(entry: JournalEntryEntity, session: ClientSession) {
    const [created] = await this.journals.create([entry], { session });
    return created.toObject();
  }

  findBySource(sourceType: string, sourceId: string, session?: ClientSession) {
    return this.journals
      .findOne({ sourceType, sourceId })
      .session(session ?? null)
      .lean();
  }

  findByIdempotencyKey(idempotencyKey: string, session?: ClientSession) {
    return this.journals
      .findOne({ idempotencyKey })
      .session(session ?? null)
      .lean();
  }

  listEntries(from?: Date, to?: Date) {
    const date: Record<string, Date> = {};
    if (from) date.$gte = from;
    if (to) date.$lt = to;
    return this.journals
      .find(Object.keys(date).length ? { date } : {})
      .sort({ date: -1, createdAt: -1 })
      .lean();
  }

  balances(
    from: Date | undefined,
    to: Date,
  ): Promise<Array<{ _id: string; debit: number; credit: number }>> {
    const date: Record<string, Date> = { $lt: to };
    if (from) date.$gte = from;
    return this.journals
      .aggregate([
        { $match: { date } },
        { $unwind: '$lines' },
        {
          $group: {
            _id: '$lines.accountCode',
            debit: { $sum: '$lines.debit' },
            credit: { $sum: '$lines.credit' },
          },
        },
      ])
      .exec();
  }

  getPeriod(period: string) {
    return this.periods.findOne({ period }).lean();
  }
  listPeriods() {
    return this.periods.find().sort({ period: -1 }).lean();
  }

  closePeriod(period: string, by: string, session: ClientSession) {
    return this.periods
      .findOneAndUpdate(
        { period, closed: false },
        { $set: { closed: true, closedAt: new Date(), closedBy: by } },
        { new: true, session },
      )
      .lean();
  }
}
