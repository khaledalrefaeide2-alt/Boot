import type { NextRequest } from 'next/server';
import { jsonError, jsonOk } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { assertOpen } from '@/lib/campaigns/access';
import { writeCampaign, type CampaignParams } from '@/lib/campaigns/http';
import { scanCampaign } from '@/lib/campaigns/linking';

/** فحصٌ كامل لمنشورات الفترة بقواعد الحملة */
export async function POST(_request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign } = await writeCampaign(PERMISSIONS.CAMPAIGNS_LINK, params);
    assertOpen(campaign);
    const scan = await scanCampaign(campaign.id, { full: true });
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_POSTS_LINKED, entityType: 'campaign', entityId: campaign.id,
      summary: `فحص تلقائي لحملة «${campaign.name}»: ${scan.approved} معتمد و${scan.pending} للمراجعة`,
      metadata: { ...scan },
    });
    return jsonOk({ scan });
  } catch (error) {
    return jsonError(error);
  }
}
