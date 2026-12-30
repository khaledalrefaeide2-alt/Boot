import type { NextRequest } from 'next/server';
import type { Prisma } from '@/generated/prisma';
import { prisma } from '@/lib/db';
import { errors, jsonError, jsonOk, parseBody, parseQuery } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { assertOpen, visibleLinks } from '@/lib/campaigns/access';
import { readCampaign, writeCampaign, type CampaignParams } from '@/lib/campaigns/http';
import { decideLinks, linkPosts } from '@/lib/campaigns/linking';
import { LINK_STATUS } from '@/lib/domain/campaigns';
import { POST_LIST_SELECT, postSearchWhere } from '@/lib/queries/posts';
import { campaignPostsSchema, decidePostsSchema, linkPostsSchema } from '@/lib/validation/campaigns';

/** منشورات الحملة، ومع كلٍّ منها من ربطه ومتى ولماذا */
export async function GET(request: NextRequest, { params }: CampaignParams) {
  try {
    const { campaign, scope } = await readCampaign(PERMISSIONS.CAMPAIGNS_VIEW, params);
    const query = parseQuery(request, campaignPostsSchema);
    const where: Prisma.CampaignPostWhereInput = {
      AND: [
        { campaignId: campaign.id },
        visibleLinks(scope),
        query.method ? { method: query.method } : {},
        {
          post: {
            ...(query.platformId ? { platformId: query.platformId } : {}),
            ...(query.accountId ? { accountId: query.accountId } : {}),
            ...postSearchWhere(query.q),
          },
        },
      ],
    };
    const direction = 'desc' as const;
    const [total, links, counts] = await Promise.all([
      prisma.campaignPost.count({ where: { AND: [where, { status: query.status }] } }),
      prisma.campaignPost.findMany({
        where: { AND: [where, { status: query.status }] },
        orderBy: [
          query.sort === 'linkedAt' ? { linkedAt: direction }
            : query.sort === 'engagement' ? { post: { engagementTotal: direction } }
              : { post: { publishedAt: { sort: direction, nulls: 'last' } } },
          { id: 'asc' },
        ],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { post: { select: POST_LIST_SELECT } },
      }),
      prisma.campaignPost.groupBy({ by: ['status'], where, _count: { _all: true } }),
    ]);

    const users = await prisma.user.findMany({
      where: { id: { in: [...new Set(links.flatMap((link) => [link.linkedById, link.decidedById]))].flatMap((id) => id ?? []) } },
      select: { id: true, name: true },
    });
    const nameOf = (id: string | null) => users.find((user) => user.id === id)?.name ?? null;
    return jsonOk({
      total, page: query.page, pageSize: query.pageSize,
      counts: Object.fromEntries((['APPROVED', 'PENDING', 'EXCLUDED'] as const).map((status) => [
        status, counts.find((row) => row.status === status)?._count._all ?? 0,
      ])),
      links: links.map(({ post, ...link }) => ({
        post, status: link.status, method: link.method, reason: link.reason, materialId: link.materialId,
        linkedAt: link.linkedAt, linkedBy: nameOf(link.linkedById), decidedAt: link.decidedAt, decidedBy: nameOf(link.decidedById),
      })),
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** ربطٌ يدوي — منشورٌ أو دفعة */
export async function POST(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign, scope } = await writeCampaign(PERMISSIONS.CAMPAIGNS_LINK, params);
    assertOpen(campaign);
    const input = await parseBody(request, linkPostsSchema);
    const result = await linkPosts({
      campaignId: campaign.id, postIds: input.postIds, method: 'MANUAL', scope, actorId: actor.id,
      reason: 'اختيار يدوي', restoreExcluded: input.restoreExcluded,
    });
    if (result.linked + result.approved > 0) {
      await audit(actor, {
        action: AUDIT_ACTIONS.CAMPAIGN_POSTS_LINKED, entityType: 'campaign', entityId: campaign.id,
        summary: `ربط ${result.linked + result.approved} منشوراً يدوياً بحملة «${campaign.name}»`,
        metadata: { ...result, postIds: input.postIds.slice(0, 50) },
      });
    }
    return jsonOk({ result, campaign: { id: campaign.id, name: campaign.name } });
  } catch (error) {
    return jsonError(error);
  }
}

/** الاعتماد والاستبعاد، ونسبة المنشور إلى مادةٍ من خطة العمل */
export async function PATCH(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign, scope } = await writeCampaign(PERMISSIONS.CAMPAIGNS_LINK, params);
    assertOpen(campaign);
    const input = await parseBody(request, decidePostsSchema);

    if ('materialId' in input) {
      if (input.materialId && !(await prisma.campaignMaterial.count({ where: { id: input.materialId, campaignId: campaign.id } }))) {
        throw errors.badRequest('المادة ليست في خطة هذه الحملة');
      }
      const { count } = await prisma.campaignPost.updateMany({
        where: { campaignId: campaign.id, postId: { in: input.postIds }, ...visibleLinks(scope) }, data: { materialId: input.materialId },
      });
      return jsonOk({ updated: count });
    }

    const postIds = 'postIds' in input ? input.postIds : null;
    const updated = await decideLinks({
      campaignId: campaign.id, postIds, status: input.status, scope, actorId: actor.id,
      restoreExcluded: 'restoreExcluded' in input && input.restoreExcluded,
    });
    if (updated > 0) {
      await audit(actor, {
        action: AUDIT_ACTIONS.CAMPAIGN_POSTS_DECIDED, entityType: 'campaign', entityId: campaign.id,
        summary: `${updated} منشوراً في حملة «${campaign.name}»: ${LINK_STATUS[input.status].label}`,
        metadata: { status: input.status, updated, postIds: postIds?.slice(0, 50) ?? 'كل المقترحات' },
      });
    }
    return jsonOk({ updated });
  } catch (error) {
    return jsonError(error);
  }
}
