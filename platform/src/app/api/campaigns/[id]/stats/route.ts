import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { errors, jsonError, jsonOk, parseQuery } from '@/lib/api';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { intersectScope } from '@/lib/auth/account-scope';
import { isPartialView } from '@/lib/campaigns/access';
import { readCampaign, type CampaignParams } from '@/lib/campaigns/http';
import { getCampaignBreakdown, getCampaignTopPosts, getCampaignTotals, type StatsFilter } from '@/lib/campaigns/stats';
import { fromColumn } from '@/lib/domain/campaigns';
import { campaignStatsSchema } from '@/lib/validation/campaigns';

const range = (from?: string, to?: string) => (from && to ? { from, to } : null);

/** لوحة الأداء — والمقارنة بالفلاتر نفسها على فترةٍ أخرى */
export async function GET(request: NextRequest, { params }: CampaignParams) {
  try {
    const { campaign, scope } = await readCampaign(PERMISSIONS.CAMPAIGNS_VIEW, params);
    const query = parseQuery(request, campaignStatsSchema);
    const period = range(query.from, query.to);
    const compare = range(query.compareFrom, query.compareTo);
    if ([period, compare].some((item) => item && item.from > item.to)) throw errors.badRequest('بداية الفترة بعد نهايتها');

    const filter: StatsFilter = {
      scope: intersectScope(scope, query.accountId), range: period, platformIds: query.platformId,
    };
    const partial = await isPartialView(campaign, scope);
    const [breakdown, topPosts, comparison, history] = await Promise.all([
      getCampaignBreakdown(campaign.id, filter),
      getCampaignTopPosts(campaign.id, filter, 6),
      compare ? getCampaignTotals(campaign.id, { ...filter, range: compare }) : null,
      // تاريخ القراءات للحملة كلّها — فلا يُعرض لمن يرى بعضها
      partial ? [] : prisma.campaignDailyMetric.findMany({ where: { campaignId: campaign.id }, orderBy: { day: 'asc' } }),
    ]);
    return jsonOk({
      ...breakdown, topPosts, comparison, partial,
      history: history.map((row) => ({
        date: fromColumn(row.day)!, posts: row.posts, engagement: Number(row.engagement), views: Number(row.views),
      })),
    });
  } catch (error) {
    return jsonError(error);
  }
}
