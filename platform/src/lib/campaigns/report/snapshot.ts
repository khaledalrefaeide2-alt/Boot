import 'server-only';
import sharp from 'sharp';
import { prisma } from '@/lib/db';
import type { AccountScope } from '@/lib/auth/account-scope';
import {
  CAMPAIGN_METRICS, CAMPAIGN_STATUS, MATERIAL_STATUS, TASK_STATUS, campaignDays, fromColumn, isOverdue, previousRange,
  type CampaignReportType, type DayRange,
} from '@/lib/domain/campaigns';
import { endOfDay, startOfDay } from '@/lib/domain/time-zone';
import { readThumbnail } from '@/lib/media/store';
import { getOperationalSettings } from '@/lib/settings';
import { formatNumber, safeExternalUrl } from '@/lib/utils';
import type { LoadedCampaign } from '../access';
import { isPartialView, visibleLinks } from '../access';
import { getCampaignBreakdown, getCampaignTotals, getKpiProgress, type CampaignGroupRow, type StatsFilter } from '../stats';
import type { ReportGroup, ReportPost, ReportSnapshot } from './types';

/** سجلّ الروابط في اللقطة — وما فوقه يُقال إنه حُذف ولا يُسكت عنه */
const MAX_POSTS = 1000;
const TOP_POSTS = 10;

export interface ReportFilters {
  platformIds: string[];
  accountIds: string[];
}

async function toJpeg(data: Uint8Array | null, width: number, height: number): Promise<string | null> {
  if (!data) return null;
  return sharp(data, { failOn: 'none' }).resize(width, height, { fit: 'cover' }).flatten({ background: '#ffffff' })
    .jpeg({ quality: 72, mozjpeg: true }).toBuffer().then((buffer) => buffer.toString('base64'), () => null);
}

const group = ({ id: _id, platformCode: _code, ...row }: CampaignGroupRow): ReportGroup => row;

export async function buildSnapshot(options: {
  campaign: LoadedCampaign;
  scope: AccountScope;
  type: CampaignReportType;
  period: DayRange;
  filters: ReportFilters;
}): Promise<{ snapshot: ReportSnapshot; accountIds: string[] }> {
  const { campaign, scope, period } = options;
  const bounds = campaignDays(campaign);
  const selected: Omit<StatsFilter, 'range'> = {
    scope, platformIds: options.filters.platformIds, accountIds: options.filters.accountIds,
  };
  /*
   * الختامي يشمل كلّ معتمد ولو نُشر خارج المدة وأُضيف يدوياً: لوحة الأداء
   * تعدّه، ورقمان للحملة الواحدة يُسقطان الثقة بكليهما.
   */
  const range = options.type === 'FINAL' ? null : period;
  const before = previousRange(period);
  const comparable = options.type !== 'FINAL' && before.from >= bounds.from;

  const postWhere = {
    isHidden: false,
    campaignLinks: { some: { campaignId: campaign.id, status: 'APPROVED' as const } },
    AND: [
      scope === null ? {} : { accountId: { in: scope } },
      options.filters.accountIds.length > 0 ? { accountId: { in: options.filters.accountIds } } : {},
      options.filters.platformIds.length > 0 ? { platformId: { in: options.filters.platformIds } } : {},
      range ? { publishedAt: { gte: startOfDay(range.from), lte: endOfDay(range.to) } } : {},
    ],
  };

  const [breakdown, previous, whole, partial, rows, tasks, materials, cover, manager, settings, platforms, accounts, pending] = await Promise.all([
    getCampaignBreakdown(campaign.id, { ...selected, range }),
    comparable ? getCampaignTotals(campaign.id, { ...selected, range: before }) : null,
    getCampaignBreakdown(campaign.id, { scope }),
    isPartialView(campaign, scope),
    prisma.post.findMany({
      where: postWhere,
      orderBy: [{ engagementTotal: 'desc' }, { views: 'desc' }, { id: 'asc' }],
      take: MAX_POSTS,
      select: {
        url: true, text: true, publishedAt: true, likes: true, comments: true, shares: true, views: true, engagementTotal: true,
        missingMetrics: true, mediaKey: true, account: { select: { name: true } }, platform: { select: { name: true } },
      },
    }),
    prisma.campaignTask.findMany({
      where: { campaignId: campaign.id }, orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
      include: { assignee: { select: { name: true } } },
    }),
    prisma.campaignMaterial.findMany({
      where: { campaignId: campaign.id }, orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
      include: { _count: { select: { posts: { where: { status: 'APPROVED', ...visibleLinks(scope) } } } } },
    }),
    prisma.campaignCover.findUnique({ where: { campaignId: campaign.id }, select: { data: true } }),
    campaign.managerId ? prisma.user.findUnique({ where: { id: campaign.managerId }, select: { name: true } }) : null,
    getOperationalSettings(),
    prisma.platform.findMany({ where: { id: { in: options.filters.platformIds } }, select: { name: true } }),
    prisma.account.findMany({ where: { id: { in: options.filters.accountIds } }, select: { name: true } }),
    prisma.campaignPost.count({ where: { campaignId: campaign.id, status: 'PENDING', ...visibleLinks(scope) } }),
  ]);

  const progress = await getKpiProgress(campaign.id, scope, whole.totals);
  const known = (row: (typeof rows)[number], metric: 'likes' | 'comments' | 'shares') =>
    row[metric] === 0 && row.missingMetrics.includes(metric) ? null : row[metric];
  const posts: ReportPost[] = rows.map((row) => ({
    url: safeExternalUrl(row.url) ?? '',
    text: (row.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 280),
    account: row.account.name, platform: row.platform.name, publishedAt: row.publishedAt?.toISOString() ?? null,
    likes: known(row, 'likes'), comments: known(row, 'comments'), shares: known(row, 'shares'),
    views: row.views > 0 ? row.views : null, engagement: row.engagementTotal,
  }));
  const images = await Promise.all(rows.slice(0, TOP_POSTS).map(async (row) =>
    toJpeg(row.mediaKey ? await readThumbnail(row.mediaKey).catch(() => null) : null, 260, 180)));

  const { totals } = breakdown;
  const dataNotes = [
    `الأرقام من ${formatNumber(totals.posts)} منشوراً معتمداً، كلٌّ منها مرّة واحدة، بآخر قراءة استُخرجت له قبل إنشاء التقرير.`,
    'الوصول غير متاح في بيانات المنصات المستخرجة. ولا يُقرأ مجموع المشاهدات جمهوراً فريداً: الشخص الواحد قد يشاهد أكثر من مرّة.',
  ];
  if (totals.posts > totals.viewsReported) {
    dataNotes.push(`لم تُعلن المنصات مشاهدات ${formatNumber(totals.posts - totals.viewsReported)} من أصل ${formatNumber(totals.posts)} منشوراً. فهي خارج مجموع المشاهدات، ولا تُحسب صفراً.`);
  }
  if (options.type === 'FINAL') {
    const inside = await getCampaignTotals(campaign.id, { ...selected, range: bounds });
    const outside = totals.posts - inside.posts;
    if (outside > 0) dataNotes.push(`منها ${formatNumber(outside)} منشوراً نُشر خارج مدة الحملة واعتمده الفريق.`);
  }
  if (progress.kpis.length > 0) dataNotes.push('مؤشرات الأهداف محسوبة على الحملة كلّها حتى تاريخ إنشاء التقرير، لا على فترته وحدها.');
  if (pending > 0) dataNotes.push(`${formatNumber(pending)} منشوراً ما زال بانتظار المراجعة، ولا يدخل في أيّ رقم هنا.`);
  if (rows.length === MAX_POSTS && totals.posts > MAX_POSTS) dataNotes.push(`سجلّ الروابط يضمّ أعلى ${formatNumber(MAX_POSTS)} منشور تفاعلاً، والمجاميع تشمل الكلّ.`);
  if (partial) dataNotes.push('أُعدّ التقرير ضمن نطاق محدّد من حسابات الحملة، فلا تُنسب أرقامه إلى أهدافها الكلية.');

  const snapshot: ReportSnapshot = {
    version: 1,
    createdAt: new Date().toISOString(),
    appName: settings.appName, organization: settings.organization,
    campaign: {
      name: campaign.name, description: campaign.description, objectives: campaign.objectives, department: campaign.department,
      teams: campaign.teams, manager: manager?.name ?? null, status: CAMPAIGN_STATUS[campaign.status].label,
      startDate: bounds.from, endDate: bounds.to,
      cover: await toJpeg(cover?.data ?? null, 1200, 560),
    },
    period,
    filters: { platforms: platforms.map((row) => row.name), accounts: accounts.map((row) => row.name) },
    totals,
    previous: previous ? { period: before, totals: previous } : null,
    kpis: partial
      ? progress.kpis.map((kpi) => ({ ...kpi, percent: null, ...(CAMPAIGN_METRICS[kpi.metric].manual ? { value: null, manualValue: null } : {}) }))
      : progress.kpis,
    percent: partial ? null : progress.percent,
    series: breakdown.series.map(({ date, posts: count, engagement, views }) => ({ date, posts: count, engagement, views })),
    byAccount: breakdown.byAccount.map(group),
    byPlatform: breakdown.byPlatform.map(group),
    topPosts: posts.slice(0, TOP_POSTS).map((post, index) => ({ ...post, image: images[index] ?? null })),
    posts: [...posts].sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '')),
    tasks: tasks.map((task) => ({
      title: task.title, status: TASK_STATUS[task.status].label, assignee: task.assignee?.name ?? task.team, dueDate: fromColumn(task.dueDate),
      done: task.status === 'DONE', overdue: isOverdue(fromColumn(task.dueDate), task.status === 'DONE'), result: task.result,
    })),
    materials: materials.map((material) => ({
      title: material.title, kind: material.kind, status: MATERIAL_STATUS[material.status].label, dueDate: fromColumn(material.dueDate),
      posts: material._count.posts, url: safeExternalUrl(material.url),
    })),
    dataNotes,
  };
  // الأهداف محسوبة على الحملة كلّها، فحساباتها كلّها داخلة في اللقطة
  return { snapshot, accountIds: whole.byAccount.map((row) => row.id) };
}

