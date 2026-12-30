import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { errors, jsonError, jsonOk, parseBody } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { writeCampaign, type CampaignParams } from '@/lib/campaigns/http';
import { CAMPAIGN_METRICS, type CampaignMetric } from '@/lib/domain/campaigns';
import { kpiValueSchema } from '@/lib/validation/campaigns';

/** قيمةٌ يدوية بمصدرها — للوصول وللمؤشرات المخصّصة وحدها، وما سواها يُحسب */
export async function PATCH(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign } = await writeCampaign(PERMISSIONS.CAMPAIGNS_MANAGE, params, { edit: true });
    const input = await parseBody(request, kpiValueSchema);
    const kpi = await prisma.campaignKpi.findFirst({ where: { id: input.kpiId, campaignId: campaign.id } });
    if (!kpi) throw errors.notFound('المؤشر غير موجود');
    if (!CAMPAIGN_METRICS[kpi.metric as CampaignMetric]?.manual) {
      throw errors.badRequest('هذا المؤشر يُحسب من المنشورات، ولا تُدخل قيمته يدوياً');
    }
    await prisma.campaignKpi.update({
      where: { id: kpi.id },
      data: { manualValue: input.value, manualSource: input.source, manualAt: new Date(), manualById: actor.id },
    });
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_UPDATED, entityType: 'campaign', entityId: campaign.id,
      summary: `إدخال قيمة «${kpi.label}» في حملة «${campaign.name}»`,
      metadata: { before: kpi.manualValue, after: input.value, source: input.source },
    });
    return jsonOk({ updated: true });
  } catch (error) {
    return jsonError(error);
  }
}
