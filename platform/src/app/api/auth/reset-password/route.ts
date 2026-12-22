import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { errors, jsonError, jsonOk, parseBody, requireTrustedOrigin } from '@/lib/api';
import { resetPasswordSchema } from '@/lib/validation/auth';
import { hashPassword, hashToken } from '@/lib/auth/password';
import { revokeAllSessions } from '@/lib/auth/session';
import { rateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { clearLoginLocks, rateLimitAddress } from '@/lib/auth/login-guard';
import { audit, AUDIT_ACTIONS, requestMeta } from '@/lib/audit';

export async function POST(request: NextRequest) {
  try {
    await requireTrustedOrigin();
    const meta = await requestMeta();
    const limit = await rateLimit(
      `reset-submit:${rateLimitAddress(meta.ipAddress)}`,
      RATE_LIMITS.PASSWORD_RESET.limit,
      RATE_LIMITS.PASSWORD_RESET.window,
    );
    if (!limit.allowed) throw errors.tooMany('محاولات كثيرة، حاول بعد ساعة');

    const { token, password } = await parseBody(request, resetPasswordSchema);

    const record = await prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: {
        id: true,
        usedAt: true,
        expiresAt: true,
        user: { select: { id: true, email: true, role: true, status: true } },
      },
    });

    if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) {
      throw errors.badRequest('رابط الاستعادة غير صالح أو منتهي الصلاحية');
    }
    if (record.user.status === 'DISABLED') {
      throw errors.forbidden('حسابك معطل');
    }

    const passwordHash = await hashPassword(password);

    /*
     * ★ الرمز يُحجز بشرطٍ في القاعدة، لا بقراءةٍ سبقت.
     *
     *   كان يُقرأ «غير مستعمل» ثمّ يُكتب «استُعمل» بعد تجزئةٍ تأخذ ثلث
     *   ثانية. فأربعة طلباتٍ متوازية بالرمز نفسه نجحت كلّها، وآخرها غلب:
     *   من سُرّب إليه الرابط يسابق صاحبه فيضع كلمته هو، وصاحبه يرى «نجح».
     *
     *   و`updateMany` بشرط `usedAt: null` يجعل القاعدة هي الحَكَم: واحدٌ
     *   فقط يُحدّث الصفّ، والباقون يجدون العدد صفراً.
     */
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw errors.badRequest('رابط الاستعادة غير صالح أو منتهي الصلاحية');
      }
      await tx.user.update({
        where: { id: record.user.id },
        data: {
          passwordHash,
          failedLoginCount: 0,
          lockedUntil: null,
          mustChangePassword: false,
        },
      });
      // إبطال كل الرموز الأخرى للمستخدم نفسه
      await tx.passwordResetToken.updateMany({
        where: { userId: record.user.id, usedAt: null },
        data: { usedAt: new Date() },
      });
    });

    // كل الجلسات القديمة تُبطل بعد تغيير كلمة المرور
    await revokeAllSessions(record.user.id);

    // رفع أي حجب على محاولات الدخول حتى يدخل المستخدم فوراً بكلمته الجديدة
    await clearLoginLocks(record.user.email);

    await audit(
      { id: record.user.id, email: record.user.email, role: record.user.role },
      {
        action: AUDIT_ACTIONS.PASSWORD_RESET_COMPLETED,
        entityType: 'user',
        entityId: record.user.id,
        summary: 'تمت استعادة كلمة المرور وإبطال الجلسات السابقة',
      },
    );

    return jsonOk({ message: 'تم تغيير كلمة المرور بنجاح، يمكنك تسجيل الدخول الآن' });
  } catch (error) {
    return jsonError(error);
  }
}
