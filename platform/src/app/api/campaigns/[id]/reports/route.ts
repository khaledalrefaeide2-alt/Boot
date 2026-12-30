import type { NextRequest } from 'next/server';
import { jsonError, jsonOk, parseBody } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { assertOpen } from '@/lib/campaigns/access';
import { readCampaign, writeCampaign, type CampaignParams } from '@/lib/campaigns/http';
import { createReport, listReports } from '@/lib/campaigns/report/service';
import { createReportSchema } from '@/lib/validation/campaigns';

export async function GET(_request: NextRequest, { params }: CampaignParams) {
  try {
    const { campaign, scope } = await readCampaign(PERMISSIONS.CAMPAIGNS_VIEW, params);
    return jsonOk({ reports: await listReports(campaign.id, scope) });
  } catch (error) {
    return jsonError(error);
  }
}

/** مسودة تقرير بلقطةٍ من أرقام اللحظة */
export async function POST(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign, scope } = await writeCampaign(PERMISSIONS.CAMPAIGNS_MANAGE, params);
    assertOpen(campaign);
    const input = await parseBody(request, createReportSchema);
    const report = await createReport({ campaign, scope, actorId: actor.id, input });
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_REPORT_CREATED, entityType: 'campaign', entityId: campaign.id,
      summary: `إنشاء «${report.title}»`, metadata: { reportId: report.id, type: input.type },
    });
    return jsonOk({ id: report.id }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
