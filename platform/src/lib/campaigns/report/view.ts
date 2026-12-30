import { REPORT_TYPE, changePercent } from '@/lib/domain/campaigns';
import { weekStart } from '@/lib/domain/time-zone';
import { formatDate, formatDateTime, formatNumber, formatPercent, formatShortDate } from '@/lib/utils';
import { NARRATIVE_LABELS, narrativeOrigin, type NarrativeKey, type ReportHeader, type ReportNarrative, type ReportSnapshot } from './types';

/**
 * ما يُكتب في التقرير حرفاً حرفاً — يقرؤه PDF وWord معاً.
 *
 * ولو نسّق كلٌّ منهما أرقامه لخرج «غير متاح» في واحدٍ وصفرٌ في الآخر.
 */
export const MISSING = 'غير متاح';
const value = (input: number | null) => (input === null ? MISSING : formatNumber(Math.round(input)));
const lines = (text: string | null) => (text ?? '').split('\n').map((line) => line.trim().replace(/^[-*•]\s+/, '• ')).filter(Boolean);

export interface ReportBucket { label: string; posts: number; engagement: number }

/** يومي حتى شهر، ثم أسبوعي حتى ستة أشهر، ثم شهري */
export function bucketSeries(series: ReportSnapshot['series']): { unit: string; buckets: ReportBucket[] } {
  const [unit, keyOf] = series.length <= 31 ? ['يومياً', (day: string) => day] as const
    : series.length <= 186 ? ['أسبوعياً', weekStart] as const
      : ['شهرياً', (day: string) => `${day.slice(0, 7)}-01`] as const;
  const buckets = new Map<string, ReportBucket>();
  for (const point of series) {
    const key = keyOf(point.date);
    const bucket = buckets.get(key) ?? {
      label: unit === 'شهرياً' ? key.slice(0, 7) : formatShortDate(key), posts: 0, engagement: 0,
    };
    bucket.posts += point.posts;
    bucket.engagement += point.engagement;
    buckets.set(key, bucket);
  }
  return { unit, buckets: [...buckets.values()] };
}

/** سقف المحور ودرجاته: 1 أو 2 أو 5 × قوّة عشرة */
export function niceAxis(max: number): { max: number; ticks: { at: number; label: string }[] } {
  if (max <= 4) return { max: 4, ticks: [0, 1, 2, 3, 4].map((at) => ({ at, label: formatNumber(at) })) };
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= raw && Number.isInteger(candidate)) ?? 10 * power;
  const top = Math.ceil(max / step) * step;
  return { max: top, ticks: Array.from({ length: top / step + 1 }, (_, index) => ({ at: index * step, label: formatNumber(index * step) })) };
}

function delta(before: number | null | undefined, after: number | null): { text: string; direction: 'up' | 'down' | 'flat' } | null {
  const percent = changePercent(before ?? null, after);
  if (percent === null) return null;
  return {
    text: `${percent > 0 ? '+' : percent < 0 ? '−' : ''}${formatPercent(Math.abs(percent))}`,
    direction: Math.abs(percent) < 0.5 ? 'flat' : percent > 0 ? 'up' : 'down',
  };
}

export function buildReportView(snapshot: ReportSnapshot, narrative: ReportNarrative, header: ReportHeader) {
  const { totals, previous, campaign } = snapshot;
  const { unit, buckets } = bucketSeries(snapshot.series);
  const reach = snapshot.kpis.find((kpi) => kpi.metric === 'REACH');
  const split = ([['الإعجابات', totals.likes], ['التعليقات', totals.comments], ['المشاركات', totals.shares], ['الحفظ', totals.saves]] as const)
    .map(([label, amount]) => ({ label, value: value(amount), amount: amount ?? 0, share: amount !== null && totals.engagement ? formatPercent((amount / totals.engagement) * 100) : MISSING }));
  const card = (label: string, amount: number | null, before: number | null | undefined, hint = '') =>
    ({ label, value: value(amount), hint, change: delta(before, amount) });
  const peak = (rows: { engagement: number | null }[]) => Math.max(1, ...rows.map((row) => row.engagement ?? 0));
  const maxAccount = peak(snapshot.byAccount);
  const maxPlatform = peak(snapshot.byPlatform);
  const group = (max: number) => (row: ReportSnapshot['byAccount'][number]) => ({
    name: row.name, platform: row.platformName, posts: value(row.posts), views: value(row.views), engagement: value(row.engagement),
    average: value(row.posts > 0 && row.engagement !== null ? row.engagement / row.posts : null),
    bar: (row.engagement ?? 0) / max,
  });

  return {
    title: header.title,
    typeLabel: `تقرير ${REPORT_TYPE[header.type]}`,
    draft: !header.approved,
    revision: formatNumber(header.revision),
    stamp: header.approved
      ? `اعتمده ${header.approvedBy ?? 'مستخدم محذوف'} في ${formatDateTime(header.approvedAt)}`
      : 'مسودة غير معتمدة',
    owner: snapshot.organization || snapshot.appName,
    appName: snapshot.appName,
    createdAt: `${formatDateTime(snapshot.createdAt)} بتوقيت دمشق`,
    dataUpdatedAt: totals.lastUpdatedAt ? `${formatDateTime(totals.lastUpdatedAt)} بتوقيت دمشق` : MISSING,
    campaign: {
      name: campaign.name,
      hasCover: campaign.cover !== null,
      description: lines(campaign.description),
      objectives: lines(campaign.objectives).map((line) => line.replace(/^• |^\d+[.)-]\s*/, '')),
      facts: [
        ['مدة الحملة', `${formatDate(campaign.startDate)} – ${formatDate(campaign.endDate)}`],
        ['الحالة', campaign.status],
        ['الجهة', campaign.department],
        ['المسؤول', campaign.manager],
        ['الفرق', campaign.teams.join('، ')],
        ['المنصات المختارة', snapshot.filters.platforms.join('، ')],
        ['الحسابات المختارة', snapshot.filters.accounts.join('، ')],
      ].flatMap(([label, text]) => (text ? [{ label: label!, text }] : [])),
    },
    period: `${formatDate(snapshot.period.from)} – ${formatDate(snapshot.period.to)}`,
    previousPeriod: previous ? `${formatDate(previous.period.from)} – ${formatDate(previous.period.to)}` : null,
    percent: snapshot.percent === null ? null : { text: formatPercent(snapshot.percent), ratio: snapshot.percent / 100 },
    cards: [
      card('المنشورات', totals.posts, previous?.totals.posts, `${value(totals.originals)} مادة أصلية`),
      card('التفاعل', totals.engagement, previous?.totals.engagement, 'إعجاب وتعليق ومشاركة وحفظ'),
      card('المشاهدات', totals.views, previous?.totals.views, `أعلنها ${value(totals.viewsReported)} من ${value(totals.posts)} منشوراً`),
      card('الحسابات', totals.accounts, previous?.totals.accounts, `على ${value(snapshot.byPlatform.length)} من المنصات`),
      card('متوسط التفاعل', totals.posts > 0 && totals.engagement !== null ? totals.engagement / totals.posts : null,
        previous && previous.totals.posts > 0 && previous.totals.engagement !== null ? previous.totals.engagement / previous.totals.posts : null, 'للمنشور الواحد'),
      card('الوصول', reach?.value ?? null, null, reach?.value == null ? 'لا ترسله المنصات' : `للحملة كلّها · ${reach.source}`),
    ],
    split,
    kpis: snapshot.kpis.map((kpi) => ({
      label: kpi.label, target: `${formatNumber(kpi.target)}${kpi.unit ? ` ${kpi.unit}` : ''}`,
      value: kpi.value === null ? MISSING : formatNumber(Math.round(kpi.value * 10) / 10),
      percent: kpi.percent === null ? '—' : formatPercent(kpi.percent),
      ratio: kpi.percent === null ? null : Math.max(0, Math.min(1, kpi.percent / 100)),
      source: kpi.source,
    })),
    seriesUnit: unit,
    buckets,
    engagementAxis: niceAxis(Math.max(0, ...buckets.map((bucket) => bucket.engagement))),
    postsAxis: niceAxis(Math.max(0, ...buckets.map((bucket) => bucket.posts))),
    platforms: snapshot.byPlatform.map(group(maxPlatform)),
    accounts: snapshot.byAccount.slice(0, 20).map(group(maxAccount)),
    moreAccounts: Math.max(0, snapshot.byAccount.length - 20),
    topPosts: snapshot.topPosts.map((post) => ({
      url: post.url, text: post.text || 'منشور بلا نصّ', account: post.account, platform: post.platform,
      publishedAt: post.publishedAt ? formatDateTime(post.publishedAt) : 'بلا تاريخ', hasImage: post.image !== null,
      metrics: [
        { label: 'التفاعل', value: value(post.engagement) }, { label: 'المشاهدات', value: value(post.views) },
        { label: 'الإعجابات', value: value(post.likes) }, { label: 'التعليقات', value: value(post.comments) }, { label: 'المشاركات', value: value(post.shares) },
      ],
    })),
    tasks: snapshot.tasks.map((task) => ({
      title: task.title, status: task.overdue ? `${task.status} — متأخرة` : task.status, assignee: task.assignee ?? '—',
      dueDate: task.dueDate ? formatDate(task.dueDate) : '—', result: task.result ?? '—',
    })),
    materials: snapshot.materials.map((material) => ({
      title: material.title, kind: material.kind ?? '—', status: material.status, dueDate: material.dueDate ? formatDate(material.dueDate) : '—', posts: value(material.posts),
    })),
    narrative: (Object.keys(NARRATIVE_LABELS) as NarrativeKey[]).map((key) => ({
      key, label: NARRATIVE_LABELS[key], lines: lines(narrative[key].text), origin: narrativeOrigin(narrative[key]),
    })),
    dataNotes: snapshot.dataNotes,
  };
}

export type ReportView = ReturnType<typeof buildReportView>;
