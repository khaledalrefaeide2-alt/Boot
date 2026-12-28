import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { errors, jsonError, jsonOk, parseQuery, requirePermission } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { getAccountScope } from '@/lib/auth/account-scope';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { MAX_COPIED_LINKS } from '@/lib/domain/link-collection';
import { NEWEST_FIRST } from '@/lib/queries/post-order';
import { buildPostWhere } from '@/lib/queries/posts';
import { rateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { safeExternalUrl } from '@/lib/utils';
import { postFiltersSchema } from '@/lib/validation/posts';

/** روابط كلّ ما يطابق الفلاتر — الرابط وحده، ليُنسخ دفعةً واحدة */
export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission(PERMISSIONS.POSTS_VIEW);
    const limit = await rateLimit(`links:${actor.id}`, RATE_LIMITS.LINKS.limit, RATE_LIMITS.LINKS.window);
    if (!limit.allowed) throw errors.tooMany('تجاوزت حدّ نسخ الروابط في الساعة، حاول لاحقاً');

    const filters = parseQuery(request, postFiltersSchema);
    const rows = await prisma.post.findMany({
      where: { AND: [buildPostWhere(filters, await getAccountScope()), { url: { not: null } }] },
      select: { url: true },
      orderBy: NEWEST_FIRST,
      take: MAX_COPIED_LINKS + 1,
    });

    const urls = new Set<string>();
    for (const row of rows.slice(0, MAX_COPIED_LINKS)) {
      const url = safeExternalUrl(row.url);
      if (url) urls.add(url);
    }

    await audit(actor, {
      action: AUDIT_ACTIONS.LINKS_COPIED,
      entityType: 'report',
      summary: `نسخ ${urls.size} رابط منشور`,
      metadata: { count: urls.size, range: filters.range, q: filters.q },
    });

    return jsonOk({ urls: [...urls], truncated: rows.length > MAX_COPIED_LINKS });
  } catch (error) {
    return jsonError(error);
  }
}
