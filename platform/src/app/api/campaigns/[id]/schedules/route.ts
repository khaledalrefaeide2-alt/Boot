import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { jsonError, jsonOk, parseBody } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { readCampaign, writeCampaign, type CampaignParams } from '@/lib/campaigns/http';
import { nextRun } from '@/lib/campaigns/report/schedule';
import { REPORT_TYPE } from '@/lib/domain/campaigns';
import { scheduleSchema } from '@/lib/validation/campaigns';

export async function GET(_request: NextRequest, { params }: CampaignParams) {
  try {
    const { campaign } = await readCampaign(PERMISSIONS.CAMPAIGNS_VIEW, params);
    const schedules = await prisma.campaignReportSchedule.findMany({
      where: { campaignId: campaign.id },
      select: { type: true, isEnabled: true, hour: true, weekday: true, monthDay: true, nextRunAt: true, lastRunAt: true, externalDelivery: true },
    });
    return jsonOk({ schedules });
  } catch (error) {
    return jsonError(error);
  }
}

/** ولا خيار للإرسال الخارجي هنا: مُطفأ في القاعدة، ولا قناة له في المنصة */
export async function PUT(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign } = await writeCampaign(PERMISSIONS.CAMPAIGNS_MANAGE, params, { edit: true });
    const { schedules } = await parseBody(request, scheduleSchema);
    const now = new Date();
    await prisma.$transaction(schedules.map(({ type, ...rule }) => {
      const data = { ...rule, nextRunAt: rule.isEnabled ? nextRun({ type, ...rule }, now) : null, createdById: actor.id };
      return prisma.campaignReportSchedule.upsert({
        where: { campaignId_type: { campaignId: campaign.id, type } }, create: { campaignId: campaign.id, type, ...data }, update: data,
      });
    }));
    const enabled = schedules.filter((schedule) => schedule.isEnabled).map((schedule) => REPORT_TYPE[schedule.type]);
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_SCHEDULE_CHANGED, entityType: 'campaign', entityId: campaign.id,
      summary: `جدولة تقارير حملة «${campaign.name}»: ${enabled.join('، ') || 'لا شيء'}`, metadata: { schedules },
    });
    return jsonOk({ updated: true });
  } catch (error) {
    return jsonError(error);
  }
}
