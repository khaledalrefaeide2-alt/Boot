import type { NextRequest } from 'next/server';
import { jsonError, jsonOk, parseBody } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { readCampaign, writeCampaign, type CampaignParams } from '@/lib/campaigns/http';
import { getCampaignDetail, updateCampaign } from '@/lib/campaigns/service';
import { campaignSchema } from '@/lib/validation/campaigns';

export async function GET(_request: NextRequest, { params }: CampaignParams) {
  try {
    const { campaign, scope } = await readCampaign(PERMISSIONS.CAMPAIGNS_VIEW, params);
    return jsonOk({ campaign: await getCampaignDetail(campaign, scope) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign, scope } = await writeCampaign(PERMISSIONS.CAMPAIGNS_MANAGE, params, { edit: true });
    const input = await parseBody(request, campaignSchema);
    const scan = await updateCampaign(campaign, input, scope);
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_UPDATED, entityType: 'campaign', entityId: campaign.id,
      summary: `تعديل حملة «${input.name}»`,
      metadata: { status: input.status, accounts: input.accounts.length, rules: input.rules.length, kpis: input.kpis.length, ...scan },
    });
    return jsonOk({ id: campaign.id, scan });
  } catch (error) {
    return jsonError(error);
  }
}
