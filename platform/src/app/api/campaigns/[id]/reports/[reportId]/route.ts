import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { errors, jsonError, jsonOk, parseBody } from '@/lib/api';
import { rateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { can, PERMISSIONS } from '@/lib/auth/rbac';
import { isAssistantConfigured, MISSING_KEY_MESSAGE } from '@/lib/assistant/config';
import { AssistantError } from '@/lib/assistant/openai';
import { ApiError } from '@/lib/api';
import { assertOpen } from '@/lib/campaigns/access';
import { readCampaign, writeCampaign } from '@/lib/campaigns/http';
import { draftNarrative } from '@/lib/campaigns/report/ai';
import {
  applyAiNarrative, approveReport, assertDraft, deleteDraft, editReport, listReports, readNarrative, readSnapshot,
  refreshReport, requireReport, reviseReport,
} from '@/lib/campaigns/report/service';
import { fromColumn } from '@/lib/domain/campaigns';
import { updateReportSchema } from '@/lib/validation/campaigns';

type Params = { params: Promise<{ id: string; reportId: string }> };

/** التقرير ونصوصه ونسخه — والأرقام في المعاينة نفسها */
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const { campaign, scope, actor } = await readCampaign(PERMISSIONS.CAMPAIGNS_VIEW, params);
    const report = await requireReport(campaign.id, (await params).reportId, scope);
    const versions = (await listReports(campaign.id, scope)).filter((row) => row.seriesId === report.seriesId);
    const current = versions.find((row) => row.id === report.id);
    return jsonOk({
      report: {
        id: report.id, title: report.title, type: report.type, status: report.status, revision: report.revision,
        periodFrom: fromColumn(report.periodFrom)!, periodTo: fromColumn(report.periodTo)!,
        snapshotAt: readSnapshot(report).createdAt, updatedAt: report.updatedAt.toISOString(),
        createdBy: current?.createdBy ?? null, approvedBy: current?.approvedBy ?? null, approvedAt: report.approvedAt?.toISOString() ?? null,
        narrative: readNarrative(report),
      },
      campaign: { id: campaign.id, name: campaign.name, archived: campaign.archivedAt !== null },
      versions: versions.map(({ id, revision, status, createdAt }) => ({ id, revision, status, createdAt })),
      aiAvailable: isAssistantConfigured() && can(actor, PERMISSIONS.ASSISTANT_USE),
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** تحرير العنوان والنصوص — ما دام مسودة */
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const { actor, campaign, scope } = await writeCampaign(PERMISSIONS.CAMPAIGNS_MANAGE, params);
    assertOpen(campaign);
    const report = await requireReport(campaign.id, (await params).reportId, scope);
    await editReport(report, await parseBody(request, updateReportSchema));
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_REPORT_UPDATED, entityType: 'campaign', entityId: campaign.id,
      summary: `تحرير «${report.title}»`, metadata: { reportId: report.id },
    });
    return jsonOk({ updated: true });
  } catch (error) {
    return jsonError(error);
  }
}

const actionSchema = z.object({ action: z.enum(['refresh', 'ai', 'approve', 'revise']) });

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const { actor, campaign, scope } = await writeCampaign(PERMISSIONS.CAMPAIGNS_MANAGE, params);
    assertOpen(campaign);
    const { action } = await parseBody(request, actionSchema);
    const report = await requireReport(campaign.id, (await params).reportId, scope);
    const metadata = { reportId: report.id, revision: report.revision };
    const log = (auditAction: string, summary: string) =>
      audit(actor, { action: auditAction, entityType: 'campaign', entityId: campaign.id, summary, metadata });

    if (action === 'refresh') {
      await refreshReport(report, campaign, scope);
      await log(AUDIT_ACTIONS.CAMPAIGN_REPORT_UPDATED, `تحديث أرقام «${report.title}»`);
      return jsonOk({ id: report.id });
    }
    if (action === 'revise') {
      const { id } = await reviseReport(report, campaign, scope, actor.id);
      await log(AUDIT_ACTIONS.CAMPAIGN_REPORT_CREATED, `نسخة جديدة من «${report.title}»`);
      return jsonOk({ id });
    }
    if (action === 'approve') {
      if (!can(actor, PERMISSIONS.CAMPAIGNS_REPORTS_APPROVE)) throw errors.forbidden('اعتماد التقارير ليس ضمن صلاحياتك');
      await approveReport(report, actor.id);
      await log(AUDIT_ACTIONS.CAMPAIGN_REPORT_APPROVED, `اعتماد «${report.title}»`);
      return jsonOk({ id: report.id });
    }

    assertDraft(report);
    if (!can(actor, PERMISSIONS.ASSISTANT_USE)) throw errors.forbidden('استعمال الذكاء الاصطناعي ليس ضمن صلاحياتك');
    if (!isAssistantConfigured()) throw new ApiError(503, MISSING_KEY_MESSAGE);
    const limit = await rateLimit(`assistant:${actor.id}`, RATE_LIMITS.ASSISTANT.limit, RATE_LIMITS.ASSISTANT.window);
    if (!limit.allowed) throw errors.tooMany('بلغت حدّ طلبات الذكاء الاصطناعي في الساعة، حاول لاحقاً');
    await applyAiNarrative(report, await draftNarrative(readSnapshot(report)));
    await log(AUDIT_ACTIONS.CAMPAIGN_REPORT_UPDATED, `صياغة «${report.title}» بالذكاء الاصطناعي`);
    return jsonOk({ id: report.id });
  } catch (error) {
    if (error instanceof AssistantError) return jsonError(new ApiError(error.status, error.message));
    return jsonError(error);
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const { actor, campaign, scope } = await writeCampaign(PERMISSIONS.CAMPAIGNS_MANAGE, params);
    const report = await requireReport(campaign.id, (await params).reportId, scope);
    await deleteDraft(report);
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_REPORT_DELETED, entityType: 'campaign', entityId: campaign.id,
      summary: `حذف مسودة «${report.title}»`, metadata: { reportId: report.id, revision: report.revision },
    });
    return jsonOk({ deleted: true });
  } catch (error) {
    return jsonError(error);
  }
}
