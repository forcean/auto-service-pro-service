import { assertIntakeRole } from 'src/common/permission/intake-roles';

describe('assertIntakeRole (D7)', () => {
  it.each(['SO', 'ADM', 'MNG', 'SAL'])('allows %s', (role) => {
    expect(() => assertIntakeRole(role)).not.toThrow();
  });

  it.each(['ACC', 'STC', 'MEC'])('refuses %s with 4030', (role) => {
    expect(() => assertIntakeRole(role)).toThrow(
      expect.objectContaining({ resultCode: '4030' }),
    );
  });
});
