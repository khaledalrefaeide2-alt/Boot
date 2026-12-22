import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { ApiError, errors, jsonError, jsonOk, parseBody, requireAuth, requireCsrf } from '@/lib/api';
import { createSession, revokeAllSessions } from '@/lib/auth/session';
import { hashToken, verifyPassword } from '@/lib/auth/password';
import { canEnrollMfa, configuredMfaKey, consumeMfaProof, mfaAttempt } from '@/lib/auth/mfa';
import {
  encodeAuthenticatorSeed, hashRecoveryCode, matchAuthenticatorStep, newAuthenticatorSeed,
  newRecoveryCodes, openSeed, sealSeed,
} from '@/lib/auth/mfa-crypto';
import { audit, AUDIT_ACTIONS, requestMeta } from '@/lib/audit';
import { rateLimit, resetRateLimit, RATE_LIMITS } from '@/lib/rate-limit';

const inputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('begin'),
    password: z.string().min(1).max(128),
    previousCode: z.string().trim().max(32).optional(),
  }),
  z.object({ action: z.literal('confirm'), code: z.string().trim().regex(/^\d{6}$/) }),
]);

const noStore = { headers: { 'Cache-Control': 'no-store' } };

/** Enrollment and replacement always operate on the authenticated account only. */
export async function POST(request: NextRequest) {
  try {
    const actor = await requireAuth({ allowPendingMfa: true });
    if (!canEnrollMfa(actor.role)) throw errors.forbidden();
    await requireCsrf();
    if (!(await rateLimit('mfa-setup:' + actor.id, 12, 300)).allowed) {
      throw errors.tooMany('محاولات إعداد كثيرة. حاول بعد خمس دقائق.');
    }

    const key = configuredMfaKey();
    if (!key) throw new ApiError(503, 'إعداد المصادقة الثنائية غير متاح على الخادم');
    const input = await parseBody(request, inputSchema);
    const row = await prisma.user.findUnique({
      where: { id: actor.id },
      select: {
        id: true, role: true, status: true, passwordHash: true, mfaSecret: true,
        mfaPendingSecret: true, mfaPendingUntil: true, mfaRecoveryHashes: true,
      },
    });
    if (!row || row.status !== 'ACTIVE' || !canEnrollMfa(row.role)) throw errors.forbidden();

    if (input.action === 'begin') {
      /*
       * حدّ تغيير كلمة المرور نفسه وبمفتاحه: كلاهما يجيب «أهذه هي الكلمة؟»
       * لمن سرق جلسة. وكان هنا اثنتا عشرة محاولة كلّ خمس دقائق، فيُخمَّن من
       * هنا ما مُنع هناك.
       */
      const passwordKey = `password-change:${actor.id}`;
      const guess = await rateLimit(
        passwordKey,
        RATE_LIMITS.PASSWORD_CHANGE.limit,
        RATE_LIMITS.PASSWORD_CHANGE.window,
      );
      if (!guess.allowed) throw errors.tooMany('محاولات كثيرة، حاول بعد ربع ساعة');
      if (!(await verifyPassword(input.password, row.passwordHash, { priority: true }))) {
        throw errors.badRequest('كلمة المرور الحالية غير صحيحة');
      }
      await resetRateLimit(passwordKey);
      if (row.mfaSecret) {
        if (!input.previousCode) throw errors.badRequest('أدخل رمزًا حاليًا أو رمز استرداد');
        if (!(await mfaAttempt(actor.id)).allowed) throw errors.tooMany();
        if (!(await consumeMfaProof(row, input.previousCode, key))) {
          throw errors.badRequest('رمز المصادقة غير صحيح أو منتهٍ أو مستخدم');
        }
      }

      const seed = newAuthenticatorSeed();
      const until = new Date(Date.now() + 10 * 60 * 1000);
      const changed = await prisma.user.updateMany({
        where: { id: actor.id, status: 'ACTIVE', role: row.role, mfaSecret: row.mfaSecret, passwordHash: row.passwordHash, mustChangePassword: false },
        data: { mfaPendingSecret: sealSeed(seed, key, actor.id), mfaPendingUntil: until },
      });
      if (changed.count !== 1) throw errors.conflict('تغيّر حسابك. أعِد فتح الملف الشخصي.');
      return jsonOk({ setupKey: encodeAuthenticatorSeed(seed), expiresInMinutes: 10 }, noStore);
    }

    if (!row.mfaPendingSecret || !row.mfaPendingUntil || row.mfaPendingUntil <= new Date()) {
      throw errors.badRequest('انتهت مهلة الإعداد. ابدأ من جديد.');
    }
    const step = matchAuthenticatorStep(openSeed(row.mfaPendingSecret, key, actor.id), input.code);
    if (step === null) throw errors.badRequest('رمز التحقق غير صحيح. تأكد من وقت الهاتف.');

    const recoveryCodes = newRecoveryCodes();
    const activated = await prisma.user.updateMany({
      where: {
        id: actor.id, status: 'ACTIVE', role: row.role, mfaSecret: row.mfaSecret, passwordHash: row.passwordHash, mustChangePassword: false,
        mfaPendingSecret: row.mfaPendingSecret, mfaPendingUntil: { gt: new Date() },
      },
      data: {
        mfaSecret: row.mfaPendingSecret,
        mfaPendingSecret: null,
        mfaPendingUntil: null,
        mfaLastStep: step,
        mfaRecoveryHashes: recoveryCodes.map((code) => hashRecoveryCode(key, actor.id, code)!),
      },
    });
    if (activated.count !== 1) throw errors.conflict('تغيّر طلب الإعداد. ابدأ من جديد.');

    // Invalidate previously issued sessions and re-issue only this verified one.
    await revokeAllSessions(actor.id);
    await createSession(actor.id, { ...(await requestMeta()), mfaVerifiedFor: hashToken(row.mfaPendingSecret) });
    await audit(actor, {
      action: AUDIT_ACTIONS.MFA_CONFIGURED, entityType: 'auth', entityId: actor.id,
      summary: row.mfaSecret ? 'استبدال إعداد المصادقة الثنائية' : 'تفعيل المصادقة الثنائية',
    });

    return jsonOk({ recoveryCodes }, noStore);
  } catch (error) {
    return jsonError(error);
  }
}
