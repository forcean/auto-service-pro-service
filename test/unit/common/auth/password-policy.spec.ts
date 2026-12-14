import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  changeOwnPasswordDto,
  registerDto,
  resetPasswordDto,
} from 'src/routes/user-management/dtos/user-manage.dto';

const errorsFor = async (password: string): Promise<string[]> => {
  const dto = plainToInstance(resetPasswordDto, { painTextPassword: password });
  const errors = await validate(dto);
  return errors.map((error) => error.property);
};

describe('account password rule (F-008)', () => {
  it.each([
    ['shorter than 8 characters', 'Abc1234'],
    ['letters only', 'Password'],
    ['digits only', '12345678'],
    ['longer than 72 characters', `a1${'x'.repeat(71)}`],
  ])('rejects a password that is %s', async (_case, password) => {
    expect(await errorsFor(password)).toEqual(['painTextPassword']);
  });

  it.each(['Passw0rd', 'รหัสผ่าน12', `a1${'x'.repeat(70)}`])(
    'accepts %s',
    async (password) => {
      expect(await errorsFor(password)).toEqual([]);
    },
  );

  it('applies to new accounts and to the new password on change', async () => {
    const register = plainToInstance(registerDto, {
      publicId: 'u1',
      painTextPassword: 'short',
      email: 'a@b.c',
      phoneNumber: '0800000000',
      firstname: 'A',
      lastname: 'B',
      role: 'MEC',
    });
    const change = plainToInstance(changeOwnPasswordDto, {
      currentPassword: 'old',
      newPassword: 'short',
    });

    const [registerErrors, changeErrors] = await Promise.all([
      validate(register),
      validate(change),
    ]);

    expect(registerErrors.map((e) => e.property)).toEqual(['painTextPassword']);
    expect(changeErrors.map((e) => e.property)).toEqual(['newPassword']);
  });

  it('rejects a managerId that is not an ObjectId', async () => {
    const dto = plainToInstance(registerDto, {
      publicId: 'u1',
      painTextPassword: 'Passw0rd',
      email: 'a@b.c',
      phoneNumber: '0800000000',
      firstname: 'A',
      lastname: 'B',
      role: 'MEC',
      managerId: 'not-an-id',
    });

    const errors = await validate(dto);

    expect(errors.map((e) => e.property)).toEqual(['managerId']);
  });
});
