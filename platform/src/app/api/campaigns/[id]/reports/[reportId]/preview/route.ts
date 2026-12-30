import type { NextRequest } from 'next/server';
import { jsonError } from '@/lib/api';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { readCampaign } from '@/lib/campaigns/http';
import { renderReportSvg } from '@/lib/campaigns/report/render';
import { loadReportView, requireReport } from '@/lib/campaigns/report/service';

type Params = { params: Promise<{ id: string; reportId: string }> };

/** معاينة التقرير صورةً متّجهة: هي صفحات PDF نفسها، من المحرّك نفسه */
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const { campaign, scope } = await readCampaign(PERMISSIONS.CAMPAIGNS_VIEW, params);
    const report = await requireReport(campaign.id, (await params).reportId, scope);
    const etag = `"${report.id}-${report.updatedAt.getTime()}"`;
    const headers = {
      ETag: etag, 'Cache-Control': 'private, no-cache',
      // ملفٌّ مستقلّ لو فُتح في تبويبه: بلا نصوص برمجية ولا طلبات
      'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
    };
    if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
    const { view, snapshot } = await loadReportView(report);
    return new Response(await renderReportSvg(view, snapshot), { headers: { ...headers, 'Content-Type': 'image/svg+xml; charset=utf-8' } });
  } catch (error) {
    return jsonError(error);
  }
}
