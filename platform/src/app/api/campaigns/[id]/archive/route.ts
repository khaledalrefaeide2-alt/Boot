import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { errors, jsonError, jsonOk, parseBody } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { scopeCovers } from '@/lib/auth/account-scope';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { writeCampaign, type CampaignParams } from '@/lib/campaigns/http';

/** الأرشفة تُخفي ولا تحذف: المنشورات المرتبطة والتقارير باقية */
export async function POST(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign, scope } = await writeCampaign(PERMISSIONS.CAMPAIGNS_MANAGE, params);
    if (!scopeCovers(scope, campaign.accounts.map((row) => row.accountId))) throw errors.forbidden();
    const { archived } = await parseBody(request, z.object({ archived: z.boolean() }));
    await prisma.campaign.update({ where: { id: campaign.id }, data: { archivedAt: archived ? new Date() : null } });
    await audit(actor, {
      action: archived ? AUDIT_ACTIONS.CAMPAIGN_ARCHIVED : AUDIT_ACTIONS.CAMPAIGN_RESTORED,
      entityType: 'campaign', entityId: campaign.id,
      summary: `${archived ? 'أرشفة' : 'استعادة'} حملة «${campaign.name}»`,
    });
    return jsonOk({ archived });
  } catch (error) {
    return jsonError(error);
  }
}
