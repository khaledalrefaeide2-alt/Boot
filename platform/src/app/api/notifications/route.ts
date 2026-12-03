import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { jsonError, jsonOk, parseQuery, requireAuth } from '@/lib/api';
import { paginationSchema } from '@/lib/validation/common';
import { getAccountScope } from '@/lib/auth/account-scope';
import { notificationAudience } from '@/lib/notifications';
import { essentialNotificationWhere } from '@/lib/notification-policy';

const listSchema = paginationSchema.extend({
  view: z.enum(['essential', 'history']).default('essential'),
  unreadOnly: z.enum(['true', 'false']).default('false'),
});

/** تنبيهات المستخدم — الموجّهة إليه شخصياً أو إلى دوره */
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth();
    const query = parseQuery(request, listSchema);

    const audience = notificationAudience(user.id, user.role, await getAccountScope());
    const essential = essentialNotificationWhere(audience);
    const where = {
      ...(query.view === 'history' ? audience : essential),
      ...(query.unreadOnly === 'true' ? { isRead: false } : {}),
    };

    const [total, notifications, unreadCount] = await Promise.all([
      prisma.notification.count({ where }),
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.notification.count({
        where: { ...essential, isRead: false },
      }),
    ]);

    return jsonOk({ notifications, total, page: query.page, pageSize: query.pageSize, unreadCount });
  } catch (error) {
    return jsonError(error);
  }
}
