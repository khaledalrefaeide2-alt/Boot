import type { Prisma } from '@/generated/prisma';

export const PASSWORD_RESET_REQUEST_ENTITY = 'password_reset_request';

/**
 * ما يدخل قائمة التنبيهات النشطة والعداد. بقية الأحداث محفوظة في السجل.
 * KEYWORD_HIT يُنشأ فقط لكلمة فُعّل التنبيه عليها في إعدادات الرصد.
 */
export function essentialNotificationWhere(
  audience: Prisma.NotificationWhereInput,
): Prisma.NotificationWhereInput {
  return {
    AND: [
      audience,
      {
        OR: [
          { type: { in: ['USER_PENDING_APPROVAL', 'KEYWORD_HIT'] } },
          { type: 'EXTRACTION_FAILED' },
          { type: 'EXTRACTION_NO_RESULTS', severity: 'ERROR' },
          { type: 'SYSTEM', severity: 'ERROR' },
          { type: 'SYSTEM', entityType: PASSWORD_RESET_REQUEST_ENTITY },
        ],
      },
    ],
  };
}
