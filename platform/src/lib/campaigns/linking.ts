import 'server-only';
import { Prisma, type CampaignLinkMethod } from '@/generated/prisma';
import { prisma } from '@/lib/db';
import type { AccountScope } from '@/lib/auth/account-scope';
import { campaignDays } from '@/lib/domain/campaigns';
import { endOfDay, startOfDay } from '@/lib/domain/time-zone';
import { contentKey, isAccountsOnly, matchPost, prefilter, type MatchRule } from './match';

/**
 * ربط المنشورات بالحملات.
 *
 * ★ الصفّ في `campaign_posts` هو الذاكرة كلّها.
 *
 *   المعتمد والمقترح والمستبعد صفٌّ واحد لكلّ منشورٍ في كلّ حملة، يحرسه
 *   مفتاحٌ فريد في القاعدة. فالمستبعد لا يُحذف صفّه: لو حُذف لأعاده الفحص
 *   التالي، ومن استبعد منشوراً يعود إليه كلّ خمس دقائق يترك الأداة.
 */

const BATCH = 500;

const RULE_SELECT = {
  id: true, name: true, allTerms: true, anyTerms: true, hashtags: true, hashtagsAll: true, excludeTerms: true, autoApprove: true,
} satisfies Prisma.CampaignRuleSelect;

function candidateWhere(rules: MatchRule[]): Prisma.PostWhereInput {
  return {
    OR: rules.map((rule) => ({
      AND: prefilter(rule).map((group) => ({
        OR: group.map((needle) => ({ searchText: { contains: needle } })),
      })),
    })),
  };
}

export interface ScanResult {
  scanned: number;
  approved: number;
  pending: number;
  /** مقترحاتٌ لم يراجعها أحد ولم تعد القواعد تطلبها */
  removed: number;
}

/**
 * الفحص التلقائي.
 *
 * الكامل يمرّ على كلّ منشورات الفترة، والمتتابع على ما تغيّر منذ آخر فحص.
 * والتجديد بعشر دقائق إلى الوراء: منشورٌ كُتب أثناء الفحص السابق لا يفوت.
 *
 * والاعتماد بلا مراجعة لما اجتمعت فيه ثلاثة: قاعدةٌ أُذن لها، ومطابقةٌ دقيقة
 * (وسمٌ تامّ أو عبارة)، وحسابٌ من حسابات الحملة. وما نقص واحداً يُراجَع.
 */
export async function scanCampaign(campaignId: string, { full = false } = {}): Promise<ScanResult> {
  const result: ScanResult = { scanned: 0, approved: 0, pending: 0, removed: 0 };
  const startedAt = new Date();
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    select: {
      startDate: true, endDate: true, archivedAt: true, lastMatchedAt: true,
      accounts: { select: { accountId: true } },
      rules: { select: RULE_SELECT, orderBy: { sortOrder: 'asc' } },
    },
  });
  if (!campaign || campaign.archivedAt) return result;

  const accountIds = campaign.accounts.map((row) => row.accountId);
  const members = new Set(accountIds);
  // «كلّ منشورات الحسابات» بلا حسابات تعني كلّ ما في المنصة
  const rules = campaign.rules.filter((rule) => members.size > 0 || !isAccountsOnly(rule));
  const { from, to } = campaignDays(campaign);
  const since = full || !campaign.lastMatchedAt ? null : new Date(campaign.lastMatchedAt.getTime() - 10 * 60_000);

  if (!since) result.removed = await dropStaleSuggestions(campaignId, campaign, rules, members);

  if (rules.length > 0) {
    const where: Prisma.PostWhereInput = {
      isHidden: false,
      publishedAt: { gte: startOfDay(from), lte: endOfDay(to) },
      ...(members.size > 0 ? { accountId: { in: accountIds } } : {}),
      ...(since ? { updatedAt: { gte: since } } : {}),
      campaignLinks: { none: { campaignId } },
      ...candidateWhere(rules),
    };
    let cursor: string | undefined;
    for (;;) {
      const posts = await prisma.post.findMany({
        where: { ...where, ...(cursor ? { id: { gt: cursor } } : {}) },
        orderBy: { id: 'asc' },
        take: BATCH,
        select: { id: true, text: true, hashtags: true, accountId: true },
      });
      if (posts.length === 0) break;
      cursor = posts.at(-1)!.id;
      result.scanned += posts.length;

      const rows = posts.flatMap((post) => {
        const match = matchPost(post, rules);
        if (!match) return [];
        const approved = match.precise && match.autoApprove && members.has(post.accountId);
        return [{
          campaignId,
          postId: post.id,
          status: approved ? ('APPROVED' as const) : ('PENDING' as const),
          method: 'AUTO' as const,
          ruleId: match.ruleId,
          reason: match.reason,
          contentKey: contentKey(post.id, post.text),
          ...(approved ? { decidedAt: startedAt } : {}),
        }];
      });
      // فحصان متزامنان لا يتصادمان: المفتاح الفريد يُسقط الثاني بصمت
      const written = await prisma.campaignPost.createManyAndReturn({
        data: rows, skipDuplicates: true, select: { status: true },
      });
      for (const row of written) result[row.status === 'APPROVED' ? 'approved' : 'pending'] += 1;
      if (posts.length < BATCH) break;
    }
  }

  await prisma.campaign.update({ where: { id: campaignId }, data: { lastMatchedAt: startedAt } });
  return result;
}

/** ما اقترحته قاعدةٌ تغيّرت ولم يراجعه أحد يُسحب — وما بتّ فيه إنسان يبقى */
async function dropStaleSuggestions(
  campaignId: string,
  campaign: { startDate: Date; endDate: Date },
  rules: MatchRule[],
  members: Set<string>,
): Promise<number> {
  const { from, to } = campaignDays(campaign);
  const range = { gte: startOfDay(from), lte: endOfDay(to) };
  const pending = await prisma.campaignPost.findMany({
    where: { campaignId, status: 'PENDING', method: 'AUTO', decidedById: null },
    select: {
      id: true,
      post: { select: { text: true, hashtags: true, accountId: true, publishedAt: true } },
    },
  });
  const stale = pending.filter(({ post }) =>
    !post.publishedAt || post.publishedAt < range.gte || post.publishedAt > range.lte ||
    (members.size > 0 && !members.has(post.accountId)) ||
    !matchPost(post, rules));
  if (stale.length === 0) return 0;
  const { count } = await prisma.campaignPost.deleteMany({
    // الشرط يُعاد: مراجعٌ قد يكون بتّ فيه في هذه اللحظة
    where: { id: { in: stale.map((row) => row.id) }, status: 'PENDING' },
  });
  return count;
}

export interface LinkOptions {
  campaignId: string;
  postIds: string[];
  method: CampaignLinkMethod;
  scope: AccountScope;
  actorId: string | null;
  /** من طلب الربط حين يختلف عمّن أذن به */
  linkedById?: string | null;
  reason?: string;
  /** موافقةٌ صريحة على إعادة ما استُبعد */
  restoreExcluded?: boolean;
  status?: 'APPROVED' | 'PENDING';
}

export interface LinkResult {
  linked: number;
  /** كانت مقترحة فاعتُمدت */
  approved: number;
  already: number;
  /** مستبعدة سابقاً — لا تعود إلا بموافقة صريحة */
  excluded: string[];
  /** غير موجودة أو خارج النطاق أو مخفية */
  notFound: number;
}

/** ربطٌ بقرار إنسان — معتمدٌ من لحظته */
export async function linkPosts(options: LinkOptions): Promise<LinkResult> {
  const { campaignId, method, scope, actorId } = options;
  const status = options.status ?? 'APPROVED';
  const requested = [...new Set(options.postIds)];
  const posts = await prisma.post.findMany({
    where: { id: { in: requested }, isHidden: false, ...(scope === null ? {} : { accountId: { in: scope } }) },
    select: { id: true, text: true, campaignLinks: { where: { campaignId }, select: { status: true } } },
  });

  const now = new Date();
  const decision = status === 'APPROVED' ? { decidedById: actorId, decidedAt: now } : {};
  const fresh = posts.filter((post) => post.campaignLinks.length === 0);
  const withStatus = (wanted: string) =>
    posts.filter((post) => post.campaignLinks[0]?.status === wanted).map((post) => post.id);
  const excluded = withStatus('EXCLUDED');
  const pending = status === 'APPROVED' ? withStatus('PENDING') : [];

  const written = await prisma.campaignPost.createMany({
    data: fresh.map((post) => ({
      campaignId, postId: post.id, status, method,
      reason: options.reason?.slice(0, 500) ?? null,
      contentKey: contentKey(post.id, post.text),
      linkedById: options.linkedById ?? actorId,
      linkedAt: now,
      ...decision,
    })),
    skipDuplicates: true,
  });
  const revived = [...pending, ...(options.restoreExcluded ? excluded : [])];
  const approved = revived.length === 0 ? { count: 0 } : await prisma.campaignPost.updateMany({
    where: { campaignId, postId: { in: revived }, status: { in: options.restoreExcluded ? ['PENDING', 'EXCLUDED'] : ['PENDING'] } },
    data: { status: 'APPROVED', decidedById: actorId, decidedAt: now },
  });

  return {
    linked: written.count,
    approved: approved.count,
    already: posts.length - written.count - approved.count - (options.restoreExcluded ? 0 : excluded.length),
    excluded: options.restoreExcluded ? [] : excluded,
    notFound: requested.length - posts.length,
  };
}

/**
 * اعتماد المقترحات أو استبعادها.
 *
 * والاستبعاد هو «فكّ الربط»: المنشور الأصلي لا يُمسّ. واعتمادُ ما استُبعد
 * إعادةٌ له، فلا يقع إلا بـ`restoreExcluded`.
 */
export async function decideLinks(options: {
  campaignId: string;
  /** `null` كلّ المقترحات المنتظرة */
  postIds: string[] | null;
  status: 'APPROVED' | 'EXCLUDED';
  scope: AccountScope;
  actorId: string;
  restoreExcluded?: boolean;
}): Promise<number> {
  const from: Prisma.CampaignPostWhereInput['status'] =
    options.postIds === null ? 'PENDING'
      : options.status === 'EXCLUDED' ? { in: ['PENDING', 'APPROVED'] }
        : { in: options.restoreExcluded ? ['PENDING', 'EXCLUDED'] : ['PENDING'] };
  const { count } = await prisma.campaignPost.updateMany({
    where: {
      campaignId: options.campaignId,
      ...(options.postIds === null ? {} : { postId: { in: options.postIds } }),
      status: from,
      post: { isHidden: false, ...(options.scope === null ? {} : { accountId: { in: options.scope } }) },
    },
    data: { status: options.status, decidedById: options.actorId, decidedAt: new Date() },
  });
  return count;
}

/** كلّ حملةٍ قائمة: فحصٌ متتابع لما استُخرج منذ آخر مرّة */
export async function sweepCampaignMatching(): Promise<{ campaigns: number; approved: number; pending: number }> {
  // منشورات آخر يومٍ قد تُستخرج بعده بأيام
  const cutoff = new Date(Date.now() - 4 * 86_400_000);
  const campaigns = await prisma.campaign.findMany({
    where: { archivedAt: null, status: 'ACTIVE', endDate: { gte: cutoff }, rules: { some: {} } },
    select: { id: true },
  });
  const total = { campaigns: campaigns.length, approved: 0, pending: 0 };
  for (const { id } of campaigns) {
    const outcome = await scanCampaign(id);
    total.approved += outcome.approved;
    total.pending += outcome.pending;
  }
  return total;
}
