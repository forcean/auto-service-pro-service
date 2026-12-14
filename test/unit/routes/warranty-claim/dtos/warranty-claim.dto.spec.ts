import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  ApproveWarrantyClaimDto,
  CreateWarrantyClaimDto,
  RejectWarrantyClaimDto,
} from 'src/routes/warranty-claim/dtos/warranty-claim.dto';

describe('Warranty claim DTO validation', () => {
  it.each([null, '', 1.5])(
    'rejects invalid approval mileage: %p',
    async (mileage) => {
      const dto = plainToInstance(ApproveWarrantyClaimDto, { mileage });
      const errors = await validate(dto);

      expect(errors.some((error) => error.property === 'mileage')).toBe(true);
    },
  );

  it.each([15, 45, 91, 1.5])(
    'rejects warranty periods outside the policy: %p days',
    async (warrantyDays) => {
      const dto = plainToInstance(CreateWarrantyClaimDto, {
        workOrderNo: 'WO-1',
        description: 'Rework needed',
        warrantyDays,
      });
      const errors = await validate(dto);

      expect(errors.some((error) => error.property === 'warrantyDays')).toBe(
        true,
      );
    },
  );

  it.each([
    { workOrderNo: '   ', description: 'Rework needed' },
    { workOrderNo: 'WO-1', description: '   ' },
  ])('rejects blank claim fields: %p', async (fields) => {
    const dto = plainToInstance(CreateWarrantyClaimDto, fields);
    const errors = await validate(dto);

    expect(errors.length).toBeGreaterThan(0);
  });

  it('rejects a blank rejection reason', async () => {
    const dto = plainToInstance(RejectWarrantyClaimDto, { reason: '   ' });
    const errors = await validate(dto);

    expect(errors.some((error) => error.property === 'reason')).toBe(true);
  });

  it.each([30, 60, 90])(
    'accepts a supported warranty period: %p days',
    async (warrantyDays) => {
      const dto = plainToInstance(CreateWarrantyClaimDto, {
        workOrderNo: 'WO-1',
        description: 'Rework needed',
        warrantyDays,
      });

      await expect(validate(dto)).resolves.toHaveLength(0);
    },
  );
});
