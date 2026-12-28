import { describe, it, expect } from 'vitest';
import { LoginSchema, RegisterUserSchema, ForgotPasswordSchema } from '../src/modules/auth/auth.schema';
import { InviteUserSchema } from '../src/modules/users/users.schema';

// A phone that auto-capitalises "Ameen@…" (or autofill adding a space) used to miss
// the account, count as a wrong password, and lock the real account after 10 tries.
describe('email normalisation at the auth boundary', () => {
  const messy = '  Ameen@Banihal.IN ';
  it.each([
    ['login', () => LoginSchema.parse({ email: messy, password: 'x' }).email],
    ['register-user', () => RegisterUserSchema.parse({ email: messy, name: 'Ameen', password: 'Str0ng!Passw0rd#' }).email],
    ['forgot-password', () => ForgotPasswordSchema.parse({ email: messy }).email],
    ['invite', () => InviteUserSchema.parse({ email: messy, name: 'Ameen', role: 'USER' }).email],
  ])('%s trims and lowercases', (_n, parse) => {
    expect(parse()).toBe('ameen@banihal.in');
  });
});
