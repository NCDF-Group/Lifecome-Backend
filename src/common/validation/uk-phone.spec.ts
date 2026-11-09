import { describe, expect, it } from 'vitest';

import { RegisterSchema } from '../../modules/identity/dto/register.dto';
import { UpsertMyProfileSchema } from '../../modules/patient/dto/patient.dto';
import { toUkMobile } from './uk-phone';

describe('toUkMobile', () => {
  it.each([
    ['07700 900123', '+447700900123'],
    ['7700 900123', '+447700900123'],
    ['+44 7700 900123', '+447700900123'],
    ['+44 (0)7700 900123', '+447700900123'],
    ['447700900123', '+447700900123'],
    ['07700-900-123', '+447700900123'],
  ])('reads %s as %s', (input, expected) => {
    expect(toUkMobile(input)).toBe(expected);
  });

  it.each([
    ['020 7946 0000', 'a landline'],
    ['0770 090012', 'too short'],
    ['077009001234', 'too long'],
    ['+234 803 123 4567', 'a Nigerian number'],
    ['+1 202 555 0143', 'a US number'],
    ['07700 9001ab', 'letters'],
  ])('rejects %s (%s)', (input) => {
    expect(toUkMobile(input)).toBeNull();
  });
});

describe('phone numbers at sign-up and onboarding', () => {
  const account = { email: 'alex.taylor@example.com', password: 'a-long-password' };
  const profile = { firstName: 'Alex', dateOfBirth: '1984-04-16' };

  it('stores a UK mobile given at sign-up as +44', () => {
    expect(RegisterSchema.parse({ ...account, phoneNumber: '07700 900123' }).phoneNumber).toBe('+447700900123');
  });

  it('refuses a number that is not a UK mobile at sign-up, with a clear message', () => {
    const result = RegisterSchema.safeParse({ ...account, phoneNumber: '12345678' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe('Enter a UK mobile number, like 07700 900123.');
  });

  it('stores a UK mobile saved in onboarding as +44', () => {
    expect(UpsertMyProfileSchema.parse({ ...profile, country: 'GB', phoneNumber: '+44 7700 900123' }).phoneNumber).toBe('+447700900123');
  });

  it('refuses a landline in onboarding, but still lets a Nigerian account keep its number', () => {
    expect(UpsertMyProfileSchema.safeParse({ ...profile, phoneNumber: '02079460000' }).success).toBe(false);
    expect(UpsertMyProfileSchema.parse({ ...profile, country: 'NG', phoneNumber: '+2348031234567' }).phoneNumber).toBe('+2348031234567');
  });

  it('still lets a patient clear their number', () => {
    expect(UpsertMyProfileSchema.parse({ ...profile, phoneNumber: null }).phoneNumber).toBeNull();
  });
});
