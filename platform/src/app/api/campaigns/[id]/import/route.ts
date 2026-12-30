import type { NextRequest } from 'next/server';
import { ApiError, errors, jsonError, jsonOk } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { can, PERMISSIONS } from '@/lib/auth/rbac';
import { assertOpen } from '@/lib/campaigns/access';
import { writeCampaign, type CampaignParams } from '@/lib/campaigns/http';
import { LinksFileError, parseLinksWorkbook } from '@/lib/campaigns/import';
import { remainingUrlQuota, resolveLinks, submitLinks } from '@/lib/campaigns/urls';

const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** روابط من ملف Excel: معاينةٌ لكلّ صف، ثم تنفيذٌ يقرأ الملف نفسه من جديد */
export async function POST(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign, scope } = await writeCampaign(PERMISSIONS.CAMPAIGNS_LINK, params);
    assertOpen(campaign);
    const declared = Number(request.headers.get('content-length') ?? '');
    if (!Number.isFinite(declared) || declared <= 0) throw errors.badRequest('لم يصل أي ملف');
    if (declared > MAX_FILE_BYTES + 64 * 1024) throw errors.badRequest('حجم الملف يتجاوز 5 ميغابايت');
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!form || !(file instanceof File) || file.size === 0) throw errors.badRequest('اختر ملف Excel أولاً');
    if (file.size > MAX_FILE_BYTES) throw errors.badRequest('حجم الملف يتجاوز 5 ميغابايت');

    const inputs = await parseLinksWorkbook(await file.arrayBuffer());
    if (form.get('mode') !== 'commit') {
      const [rows, quota] = await Promise.all([resolveLinks(campaign.id, scope, inputs), remainingUrlQuota()]);
      return jsonOk({ rows, quota });
    }
    const result = await submitLinks({
      campaignId: campaign.id, scope, actorId: actor.id, canExtract: can(actor, PERMISSIONS.EXTRACTION_RUN),
      inputs, method: 'EXCEL',
      extractMissing: form.get('extractMissing') === 'true', restoreExcluded: form.get('restoreExcluded') === 'true',
    });
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_POSTS_LINKED, entityType: 'campaign', entityId: campaign.id,
      summary: `استيراد ${inputs.length} رابطاً من Excel إلى حملة «${campaign.name}»: رُبط ${result.links.linked + result.links.approved}`,
      metadata: { fileName: file.name.slice(0, 200), ...result, rows: undefined },
    });
    return jsonOk({ result });
  } catch (error) {
    if (error instanceof LinksFileError) return jsonError(new ApiError(400, error.message));
    return jsonError(error);
  }
}
