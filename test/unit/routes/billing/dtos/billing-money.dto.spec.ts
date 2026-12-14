import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreatePaymentDto } from 'src/routes/billing/dtos/billing.dto';

describe('money amounts (F-037)', () => {
  const errorsFor = async (amount: number) =>
    validate(
      plainToInstance(CreatePaymentDto, {
        idempotencyKey: '3f2b8c1e-6c1d-4b8a-9b1e-2f3c4d5e6f70',
        amount,
        method: 'CASH',
      }),
    );

  it('accepts satang precision', async () => {
    const errors = await errorsFor(10.25);
    expect(errors.filter((e) => e.property === 'amount')).toEqual([]);
  });

  it('refuses more than 2 decimals', async () => {
    const errors = await errorsFor(10.005);
    expect(errors.map((e) => e.property)).toContain('amount');
  });
});
