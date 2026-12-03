import 'server-only';
import { env } from '@/lib/env';
import { prisma } from '@/lib/db';
import { rateLimit } from '@/lib/rate-limit';
import { hashRecoveryCode, matchAuthenticatorStep, openSeed } from './mfa-crypto';

export function canEnrollMfa(role: string): boolean {
  return role === 'OWNER' || role === 'ADMIN';
}

export function configuredMfaKey(): Buffer | null {
  return env.MFA_ENCRYPTION_KEY ? Buffer.from(env.MFA_ENCRYPTION_KEY, 'hex') : null;
}

export function mfaAttempt(userId: string) {
  return rateLimit('mfa-proof:' + userId, 8, 300);
}

export async function consumeMfaProof(
  row: { id: string; mfaSecret: string | null; mfaRecoveryHashes: string[] },
  code: string,
  key: Buffer,
): Promise<boolean> {
  if (!row.mfaSecret) return false;
  if (/^\d{6}$/.test(code)) {
    const step = matchAuthenticatorStep(openSeed(row.mfaSecret, key, row.id), code);
    if (step === null) return false;
    const result = await prisma.user.updateMany({
      where: {
        id: row.id, status: 'ACTIVE', mfaSecret: row.mfaSecret,
        OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: step } }],
      },
      data: { mfaLastStep: step },
    });
    return result.count === 1;
  }
  const hash = hashRecoveryCode(key, row.id, code);
  if (!hash || !row.mfaRecoveryHashes.includes(hash)) return false;
  const result = await prisma.user.updateMany({
    where: {
      id: row.id, status: 'ACTIVE', mfaSecret: row.mfaSecret,
      mfaRecoveryHashes: { equals: row.mfaRecoveryHashes },
    },
    data: { mfaRecoveryHashes: row.mfaRecoveryHashes.filter((item) => item !== hash) },
  });
  return result.count === 1;
}
