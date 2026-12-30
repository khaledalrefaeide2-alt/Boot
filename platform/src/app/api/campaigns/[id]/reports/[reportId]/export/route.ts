import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { attachmentHeaders, errors, jsonError, parseQuery } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { readCampaign } from '@/lib/campaigns/http';
import { buildReportExcel } from '@/lib/campaigns/report/excel';
import { renderReportPdf } from '@/lib/campaigns/report/render';
import { loadReportView, requireReport } from '@/lib/campaigns/report/service';
import { buildReportWord } from '@/lib/campaigns/report/word';
import { columnKey } from '@/lib/domain/time-zone';
import { rateLimit, RATE_LIMITS } from '@/lib/rate-limit';

type Params = { params: Promise<{ id: string; reportId: string }> };

const FORMATS = {
  pdf: { build: renderReportPdf, type: 'application/pdf' },
  xlsx: { build: buildReportExcel, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  docx: { build: buildReportWord, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
} as const;
const exportSchema = z.object({ format: z.enum(['pdf', 'xlsx', 'docx']) });

/** من اللقطة المحفوظة دائماً: ملفّ المعتمد بعد سنةٍ هو ملفّه يوم اعتماده */
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const { actor, campaign, scope } = await readCampaign(PERMISSIONS.REPORTS_EXPORT, params);
    const { format } = parseQuery(request, exportSchema);
    const limit = await rateLimit(`export:${actor.id}`, RATE_LIMITS.EXPORT.limit, RATE_LIMITS.EXPORT.window);
    if (!limit.allowed) throw errors.tooMany('تجاوزت حد التصدير في الساعة، حاول لاحقاً');
    const report = await requireReport(campaign.id, (await params).reportId, scope);
    const { view, snapshot } = await loadReportView(report);
    const file = await FORMATS[format].build(view, snapshot);
    await audit(actor, {
      action: AUDIT_ACTIONS.REPORT_EXPORTED, entityType: 'campaign', entityId: campaign.id,
      summary: `تصدير «${report.title}» بصيغة ${format.toUpperCase()}`, metadata: { reportId: report.id, revision: report.revision, status: report.status },
    });
    const stamp = `${columnKey(report.periodTo)}-v${report.revision}`;
    const name = `${report.title}${report.status === 'DRAFT' ? ' - مسودة' : ''} ${stamp}`.replace(/[\\/:*?"<>|\r\n]+/g, ' ').slice(0, 150);
    return new Response(new Uint8Array(file), {
      headers: attachmentHeaders(`${name}.${format}`, `campaign-report-${stamp}.${format}`, file.length, FORMATS[format].type),
    });
  } catch (error) {
    return jsonError(error);
  }
}
