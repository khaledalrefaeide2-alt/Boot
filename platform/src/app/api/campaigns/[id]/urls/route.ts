import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { errors, jsonError, jsonOk, parseBody } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { can, PERMISSIONS } from '@/lib/auth/rbac';
import { assertOpen } from '@/lib/campaigns/access';
import { readCampaign, writeCampaign, type CampaignParams } from '@/lib/campaigns/http';
import { approveUrls, assignUrlAccount, rejectUrls, remainingUrlQuota, resolveLinks, submitLinks } from '@/lib/campaigns/urls';
import { urlDecisionSchema, urlsSchema } from '@/lib/validation/campaigns';

/** الروابط التي لم تكن في القاعدة، وأين صار كلٌّ منها */
export async function GET(_request: NextRequest, { params }: CampaignParams) {
  try {
    const { campaign, scope } = await readCampaign(PERMISSIONS.CAMPAIGNS_LINK, params);
    const [rows, quota] = await Promise.all([
      prisma.campaignUrl.findMany({
        where: {
          campaignId: campaign.id,
          ...(scope === null ? {} : { OR: [{ accountId: null }, { accountId: { in: scope } }] }),
        },
        orderBy: { createdAt: 'desc' },
        take: 300,
        select: { id: true, url: true, platform: true, accountId: true, status: true, message: true, runId: true, postId: true, createdAt: true },
      }),
      remainingUrlQuota(),
    ]);
    const accounts = await prisma.account.findMany({
      where: { id: { in: rows.flatMap((row) => row.accountId ?? []) } }, select: { id: true, name: true },
    });
    return jsonOk({
      urls: rows.map((row) => ({ ...row, accountName: accounts.find((account) => account.id === row.accountId)?.name ?? null })),
      quota,
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** معاينةٌ ثم تنفيذ. والتنفيذ يحكم من جديد ولا يأخذ حكم المتصفّح */
export async function POST(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign, scope } = await writeCampaign(PERMISSIONS.CAMPAIGNS_LINK, params);
    assertOpen(campaign);
    const input = await parseBody(request, urlsSchema);
    if (input.mode === 'preview') {
      const [rows, quota] = await Promise.all([resolveLinks(campaign.id, scope, input.links), remainingUrlQuota()]);
      return jsonOk({ rows, quota });
    }
    const result = await submitLinks({
      campaignId: campaign.id, scope, actorId: actor.id, canExtract: can(actor, PERMISSIONS.EXTRACTION_RUN),
      inputs: input.links, method: 'URL', extractMissing: input.extractMissing, restoreExcluded: input.restoreExcluded,
    });
    await audit(actor, {
      action: result.queued + result.needsApproval + result.needsAccount > 0 ? AUDIT_ACTIONS.CAMPAIGN_URLS_QUEUED : AUDIT_ACTIONS.CAMPAIGN_POSTS_LINKED,
      entityType: 'campaign', entityId: campaign.id,
      summary: `إضافة ${input.links.length} رابطاً إلى حملة «${campaign.name}»: رُبط ${result.links.linked + result.links.approved} وأُرسل ${result.queued} للاستخراج`,
      metadata: { ...result, rows: undefined },
    });
    return jsonOk({ result });
  } catch (error) {
    return jsonError(error);
  }
}

/** الموافقة على الاستخراج إنفاقٌ، فإذنُها إذنُ تشغيله لا إذنُ الربط */
export async function PATCH(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign, scope } = await writeCampaign(PERMISSIONS.CAMPAIGNS_LINK, params);
    assertOpen(campaign);
    const input = await parseBody(request, urlDecisionSchema);

    if (input.action === 'assign') {
      if (!(await assignUrlAccount(campaign.id, input.id, input.accountId, scope))) {
        throw errors.badRequest('الحساب المختار ليس على منصة الرابط، أو الرابط لم يعد ينتظر حساباً');
      }
      return jsonOk({ assigned: true });
    }
    if (input.action === 'approve' && !can(actor, PERMISSIONS.EXTRACTION_RUN)) {
      throw errors.forbidden('الموافقة على الاستخراج لمن يملك صلاحية تشغيله');
    }
    const outcome = input.action === 'approve'
      ? await approveUrls(campaign.id, input.ids, actor.id, scope)
      : { rejected: await rejectUrls(campaign.id, input.ids, scope) };
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_URLS_DECIDED, entityType: 'campaign', entityId: campaign.id,
      summary: `${input.action === 'approve' ? 'الموافقة على استخراج' : 'رفض'} روابط في حملة «${campaign.name}»`,
      metadata: { ids: input.ids, ...outcome },
    });
    return jsonOk(outcome);
  } catch (error) {
    return jsonError(error);
  }
}
