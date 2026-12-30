import type { NextRequest } from 'next/server';
import { guardMutationRate, jsonError, jsonOk, parseBody, parseQuery, requireCsrf, requirePermission } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { getAccountScope } from '@/lib/auth/account-scope';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { createCampaign, listCampaigns } from '@/lib/campaigns/service';
import { campaignSchema, listCampaignsSchema } from '@/lib/validation/campaigns';

/** الحملات التي يراها المستخدم، ومجاميعها بلا تكرار المنشور المشترك */
export async function GET(request: NextRequest) {
  try {
    const actor = await requirePermission(PERMISSIONS.CAMPAIGNS_VIEW);
    return jsonOk(await listCampaigns(parseQuery(request, listCampaignsSchema), await getAccountScope(), actor.id));
  } catch (error) {
    return jsonError(error);
  }
}

/** إنشاء حملة، ثم فحص منشورات فترتها بقواعدها مباشرة */
export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission(PERMISSIONS.CAMPAIGNS_MANAGE);
    await requireCsrf();
    await guardMutationRate(actor.id);
    const input = await parseBody(request, campaignSchema);
    const { id, scan } = await createCampaign(input, await getAccountScope(), actor.id);
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_CREATED, entityType: 'campaign', entityId: id,
      summary: `إنشاء حملة «${input.name}»`,
      metadata: { accounts: input.accounts.length, rules: input.rules.length, kpis: input.kpis.length, ...scan },
    });
    return jsonOk({ id, scan }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
