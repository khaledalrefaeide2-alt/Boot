import 'server-only';
import { Prisma } from '@/generated/prisma';
import { prisma } from '@/lib/db';
import type { AccountScope } from '@/lib/auth/account-scope';
import {
  EMPTY_TOTALS,
  kpiProgress,
  overallProgress,
  type CampaignMetric,
  type CampaignTotals,
  type DayRange,
  type KpiInput,
  type KpiProgress,
} from '@/lib/domain/campaigns';
import { dayColumn, endOfDay, shiftDay, startOfDay, todayKey } from '@/lib/domain/time-zone';
import { POST_DAY } from '@/lib/queries/post-day';
import { POST_LIST_SELECT } from '@/lib/queries/posts';

/**
 * أرقام الحملات — كلّها من المنشورات المعتمدة في القاعدة، ولا رقم سواها.
 *
 * ★ الغائب ليس صفراً.
 *
 *   فيسبوك لا يعلن مشاهدات منشوراته النصّية، والعمود يحمل صفراً. فجمعُه
 *   يقول «لا مشاهدات» عن منشورٍ لا نعرف مشاهداته. فالمقياس يُحسب ممّن أعلنه
 *   (`missingMetrics`)، وإن لم يعلنه أحد فهو `null` ويُعرض «غير متاح». وصفرُ
 *   المشاهدات يُعدّ غياباً دائماً: لا منشور منشورٌ بلا مشاهدةٍ واحدة.
 *
 * ★ والمنشور مرّةٌ واحدة.
 *
 *   في الحملة يحرسه المفتاح الفريد، وعبر الحملات `DISTINCT` على معرّفه.
 */

export interface StatsFilter {
  scope: AccountScope;
  /** بلا فترة: كلّ المعتمد، ولو نُشر خارج مدة الحملة وأضيف يدوياً */
  range?: DayRange | null;
  platformIds?: string[];
  accountIds?: string[];
}

function linkedPosts(campaignIds: string[], filter: StatsFilter): Prisma.Sql {
  const conditions = [
    Prisma.sql`cp."campaignId" IN (${Prisma.join(campaignIds)})`,
    Prisma.sql`cp."status" = 'APPROVED'`,
    Prisma.sql`p."isHidden" = false`,
  ];
  if (filter.scope !== null) {
    conditions.push(filter.scope.length > 0 ? Prisma.sql`p."accountId" IN (${Prisma.join(filter.scope)})` : Prisma.sql`FALSE`);
  }
  if (filter.range) {
    conditions.push(Prisma.sql`p."publishedAt" >= ${startOfDay(filter.range.from)} AND p."publishedAt" <= ${endOfDay(filter.range.to)}`);
  }
  if (filter.platformIds?.length) conditions.push(Prisma.sql`p."platformId" IN (${Prisma.join(filter.platformIds)})`);
  if (filter.accountIds?.length) conditions.push(Prisma.sql`p."accountId" IN (${Prisma.join(filter.accountIds)})`);
  return Prisma.sql`FROM "campaign_posts" cp JOIN "posts" p ON p."id" = cp."postId" WHERE ${Prisma.join(conditions, ' AND ')}`;
}

const reported = (column: string) =>
  Prisma.raw(`SUM(p."${column}") FILTER (WHERE p."${column}" > 0 OR NOT ('${column}' = ANY(p."missingMetrics")))`);

/** المجاميع في جملةٍ واحدة — تُستعمل كاملةً ومقسومةً على يومٍ أو حساب */
const SUMS = Prisma.sql`
  COUNT(DISTINCT p."id")::int AS posts,
  COUNT(DISTINCT COALESCE(cp."materialId", cp."contentKey"))::int AS originals,
  COUNT(DISTINCT p."accountId")::int AS accounts,
  ${reported('likes')} AS likes,
  ${reported('comments')} AS comments,
  ${reported('shares')} AS shares,
  ${reported('saves')} AS saves,
  SUM(p."views") FILTER (WHERE p."views" > 0) AS views,
  COUNT(*) FILTER (WHERE p."views" > 0)::int AS "viewsReported",
  MAX(p."updatedAt") AS "lastUpdatedAt"`;

interface SumRow {
  posts: number;
  originals: number;
  accounts: number;
  likes: bigint | null;
  comments: bigint | null;
  shares: bigint | null;
  saves: bigint | null;
  views: bigint | null;
  viewsReported: number;
  lastUpdatedAt: Date | null;
}

const number = (value: bigint | null) => (value === null ? null : Number(value));

function toTotals(row: SumRow | undefined): CampaignTotals {
  if (!row || row.posts === 0) return EMPTY_TOTALS;
  const parts = [row.likes, row.comments, row.shares, row.saves].map(number);
  const known = parts.filter((value): value is number => value !== null);
  return {
    posts: row.posts,
    originals: row.originals,
    accounts: row.accounts,
    likes: parts[0]!,
    comments: parts[1]!,
    shares: parts[2]!,
    saves: parts[3]!,
    views: number(row.views),
    viewsReported: row.viewsReported,
    engagement: known.length > 0 ? known.reduce((sum, value) => sum + value, 0) : null,
    lastUpdatedAt: row.lastUpdatedAt?.toISOString() ?? null,
  };
}

export async function getCampaignTotals(campaignId: string, filter: StatsFilter): Promise<CampaignTotals> {
  const [row] = await prisma.$queryRaw<SumRow[]>`SELECT ${SUMS} ${linkedPosts([campaignId], filter)}`;
  return toTotals(row);
}

/** مجاميع كلّ حملة على حدة — لبطاقات القائمة */
export async function getTotalsByCampaign(campaignIds: string[], scope: AccountScope): Promise<Map<string, CampaignTotals>> {
  if (campaignIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<(SumRow & { campaignId: string })[]>`
    SELECT cp."campaignId", ${SUMS} ${linkedPosts(campaignIds, { scope })} GROUP BY cp."campaignId"`;
  return new Map(rows.map((row) => [row.campaignId, toTotals(row)]));
}

/** مجموع حملاتٍ معاً: المنشور المشترك بينها يُعدّ مرّة */
export async function getCombinedTotals(campaignIds: string[], scope: AccountScope): Promise<CampaignTotals & { shared: number }> {
  if (campaignIds.length === 0) return { ...EMPTY_TOTALS, shared: 0 };
  const [row] = await prisma.$queryRaw<(SumRow & { shared: number })[]>`
    WITH linked AS (
      SELECT p."id", MIN(cp."contentKey") AS "contentKey", MIN(cp."materialId") AS "materialId", COUNT(*)::int AS campaigns
      ${linkedPosts(campaignIds, { scope })} GROUP BY p."id"
    )
    SELECT ${SUMS}, COUNT(*) FILTER (WHERE cp.campaigns > 1)::int AS shared
    FROM linked cp JOIN "posts" p ON p."id" = cp."id"`;
  return { ...toTotals(row), shared: row?.shared ?? 0 };
}

export interface CampaignSeriesPoint {
  date: string;
  posts: number;
  engagement: number;
  /** فارغةٌ حين نُشر في اليوم ولم تُعلَن مشاهدات */
  views: number | null;
  likes: number;
  comments: number;
  shares: number;
}

export interface CampaignGroupRow extends CampaignTotals {
  id: string;
  name: string;
  platformCode: string;
  platformName: string;
}

export interface CampaignBreakdown {
  totals: CampaignTotals;
  series: CampaignSeriesPoint[];
  byAccount: CampaignGroupRow[];
  byPlatform: CampaignGroupRow[];
}

/** كلّ ما تقرؤه لوحة الأداء والتقرير — من مصدرٍ واحد فلا يختلفان */
export async function getCampaignBreakdown(campaignId: string, filter: StatsFilter): Promise<CampaignBreakdown> {
  const source = linkedPosts([campaignId], filter);
  const [totals, days, accounts, platforms] = await Promise.all([
    getCampaignTotals(campaignId, filter),
    prisma.$queryRaw<(SumRow & { day: string })[]>`
      SELECT ${POST_DAY} AS day, ${SUMS} ${source} AND p."publishedAt" IS NOT NULL GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<(SumRow & { id: string; name: string; platformCode: string; platformName: string })[]>`
      SELECT x.*, a."name", pl."code" AS "platformCode", pl."name" AS "platformName"
      FROM (SELECT p."accountId" AS id, ${SUMS} ${source} GROUP BY p."accountId") x
      JOIN "accounts" a ON a."id" = x.id JOIN "platforms" pl ON pl."id" = a."platformId"`,
    prisma.$queryRaw<(SumRow & { id: string; name: string; platformCode: string; platformName: string })[]>`
      SELECT x.*, pl."name", pl."code" AS "platformCode", pl."name" AS "platformName"
      FROM (SELECT p."platformId" AS id, ${SUMS} ${source} GROUP BY p."platformId") x
      JOIN "platforms" pl ON pl."id" = x.id`,
  ]);

  const group = (rows: (SumRow & { id: string; name: string; platformCode: string; platformName: string })[]): CampaignGroupRow[] =>
    rows
      .map((row) => ({ ...toTotals(row), id: row.id, name: row.name, platformCode: row.platformCode, platformName: row.platformName }))
      .sort((a, b) => (b.engagement ?? 0) - (a.engagement ?? 0) || b.posts - a.posts);

  return { totals, series: fillDays(days, filter.range ?? null), byAccount: group(accounts), byPlatform: group(platforms) };
}

/** يومٌ بلا نشر صفرٌ مرسوم لا فجوة: لم يُنشر فيه شيء، وهذا معلوم */
function fillDays(rows: (SumRow & { day: string })[], range: DayRange | null): CampaignSeriesPoint[] {
  const first = range?.from ?? rows[0]?.day;
  let last = range?.to ?? rows.at(-1)?.day;
  if (!first || !last) return [];
  const today = todayKey();
  // المستقبل ليس صفراً
  if (last > today) last = rows.at(-1) && rows.at(-1)!.day > today ? rows.at(-1)!.day : today;
  const byDay = new Map(rows.map((row) => [row.day, toTotals(row)]));
  const points: CampaignSeriesPoint[] = [];
  for (let day = first; day <= last && points.length < 1100; day = shiftDay(day, 1)) {
    const total = byDay.get(day) ?? EMPTY_TOTALS;
    points.push({
      date: day, posts: total.posts, engagement: total.engagement ?? 0, views: total.posts > 0 ? total.views : 0,
      likes: total.likes ?? 0, comments: total.comments ?? 0, shares: total.shares ?? 0,
    });
  }
  return points;
}

export async function getCampaignTopPosts(campaignId: string, filter: StatsFilter, limit = 10) {
  const accountIds = filter.accountIds?.length
    ? filter.accountIds.filter((id) => filter.scope === null || filter.scope.includes(id))
    : filter.scope;
  return prisma.post.findMany({
    where: {
      isHidden: false,
      campaignLinks: { some: { campaignId, status: 'APPROVED' } },
      ...(accountIds === null ? {} : { accountId: { in: accountIds } }),
      ...(filter.platformIds?.length ? { platformId: { in: filter.platformIds } } : {}),
      ...(filter.range ? { publishedAt: { gte: startOfDay(filter.range.from), lte: endOfDay(filter.range.to) } } : {}),
    },
    orderBy: [{ engagementTotal: 'desc' }, { views: 'desc' }, { id: 'asc' }],
    take: limit,
    select: POST_LIST_SELECT,
  });
}

type StoredKpi = Prisma.CampaignKpiGetPayload<object>;

export function toKpiInput(kpi: StoredKpi): KpiInput {
  return {
    id: kpi.id, metric: kpi.metric as CampaignMetric, label: kpi.label, unit: kpi.unit, target: kpi.target,
    manualValue: kpi.manualValue, manualSource: kpi.manualSource, manualAt: kpi.manualAt?.toISOString() ?? null,
  };
}

/** الأهداف تُقاس على الحملة كلّها دائماً، لا على الفترة المعروضة */
export async function getKpiProgress(
  campaignId: string, scope: AccountScope, totals?: CampaignTotals,
): Promise<{ kpis: KpiProgress[]; percent: number | null }> {
  const stored = await prisma.campaignKpi.findMany({ where: { campaignId }, orderBy: { sortOrder: 'asc' } });
  const whole = totals ?? await getCampaignTotals(campaignId, { scope });
  const kpis = stored.map((kpi) => kpiProgress(toKpiInput(kpi), whole));
  return { kpis, percent: overallProgress(kpis) };
}

/**
 * قراءة اليوم لكلّ حملةٍ قائمة.
 *
 * إعادة الاستخراج تكتب الأرقام فوق سابقتها، فلا يبقى في القاعدة كم كان
 * التفاعل أمس. وهذا الصفّ هو الجواب الوحيد عن «كيف نما» — يُكتب مراراً في
 * اليوم فتبقى آخر قراءاته.
 */
export async function recordDailyMetrics(): Promise<number> {
  const today = todayKey();
  const campaigns = await prisma.campaign.findMany({
    where: { archivedAt: null, startDate: { lte: dayColumn(today) }, endDate: { gte: dayColumn(shiftDay(today, -14)) } },
    select: { id: true },
  });
  const totals = await getTotalsByCampaign(campaigns.map((campaign) => campaign.id), null);
  for (const [campaignId, total] of totals) {
    const data = {
      posts: total.posts, likes: total.likes ?? 0, comments: total.comments ?? 0, shares: total.shares ?? 0,
      saves: total.saves ?? 0, views: total.views ?? 0, engagement: total.engagement ?? 0,
    };
    await prisma.campaignDailyMetric.upsert({
      where: { campaignId_day: { campaignId, day: dayColumn(today) } },
      create: { campaignId, day: dayColumn(today), ...data },
      update: data,
    });
  }
  return totals.size;
}

