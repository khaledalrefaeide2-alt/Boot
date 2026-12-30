import 'server-only';
import { Prisma } from '@/generated/prisma';
import { PLATFORM_TIME_ZONE } from '@/lib/domain/time-zone';

/**
 * يوم نشر المنشور في SQL نصّاً `YYYY-MM-DD` — للجدول `posts` باسم `p`.
 *
 * العمود بلا منطقة ومخزَّنٌ بغرينتش، فيُقال ذلك أوّلاً ثم يُحوَّل. و`DATE()`
 * وحدها تقصّ بغرينتش فتخالف `dayKey` في الخادم بين منتصف الليل والثالثة فجراً.
 */
export const POST_DAY = Prisma.raw(
  `to_char((p."publishedAt" AT TIME ZONE 'UTC') AT TIME ZONE '${PLATFORM_TIME_ZONE}', 'YYYY-MM-DD')`,
);
