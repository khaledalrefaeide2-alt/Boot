import { jsonError, jsonOk, requireAuth, requireCsrf } from '@/lib/api';
import { prisma } from '@/lib/db';
import { getAccountScope } from '@/lib/auth/account-scope';
import { notificationAudience } from '@/lib/notifications';
import { essentialNotificationWhere } from '@/lib/notification-policy';

/** تعليم التنبيهات الضرورية فقط كمقروءة؛ السجل لا يدخل العداد. */
export async function POST() {
  try {
    const user = await requireAuth();
    await requireCsrf();

    const audience = notificationAudience(user.id, user.role, await getAccountScope());
    const result = await prisma.notification.updateMany({
      where: { ...essentialNotificationWhere(audience), isRead: false },
      data: { isRead: true, readAt: new Date() },
    });

    return jsonOk({ updated: result.count });
  } catch (error) {
    return jsonError(error);
  }
}
