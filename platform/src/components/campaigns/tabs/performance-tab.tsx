'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Info, Shapes } from 'lucide-react';
import { ChartFrame } from '@/components/charts/chart-kit';
import { RankedBars, TimeArea, TimeBars } from '@/components/charts/ops-charts';
import { PlatformMark } from '@/components/charts/platform-share';
import { PostCard } from '@/components/posts/post-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/button-group';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/field';
import { METRIC_ICONS, StatCard, StatGrid } from '@/components/ui/stat-card';
import { ErrorState, SkeletonCards } from '@/components/ui/states';
import { Table, TableWrapper, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { CAMPAIGN_METRICS, changePercent, metricValue, previousRange, type CampaignMetric } from '@/lib/domain/campaigns';
import { shiftDay, todayKey } from '@/lib/domain/time-zone';
import { cn, formatDate, formatDateTime, formatNumber, formatPercent } from '@/lib/utils';
import type { CampaignDetail } from '@/lib/campaigns/service';
import { KpiTable } from '../kpi-table';
import { errorText, metricText, MISSING } from '../shared';
import { useCampaignStats } from '../use-stats';

type Series = 'posts' | 'engagement' | 'views';
const SERIES: Record<Series, string> = { posts: 'المنشورات', engagement: 'التفاعل', views: 'المشاهدات' };
const COMPARED: CampaignMetric[] = ['POSTS', 'ORIGINALS', 'ACCOUNTS', 'VIEWS', 'ENGAGEMENT', 'LIKES', 'COMMENTS', 'SHARES'];
const EMPTY = { from: '', to: '', platformId: '', accountId: '', compareFrom: '', compareTo: '' };

export function PerformanceTab({ campaign, canManage }: { campaign: CampaignDetail; canManage: boolean }) {
  const [filters, setFilters] = useState(EMPTY);
  const [series, setSeries] = useState<Series>('engagement');
  const set = (patch: Partial<typeof EMPTY>) => setFilters((current) => ({ ...current, ...patch }));
  // الفترة تُطلب كاملةً أو لا تُطلب: طرفٌ وحده يعطي أرقاماً لفترةٍ لم تُختر
  const ranged = Boolean(filters.from && filters.to);
  const comparing = Boolean(filters.compareFrom && filters.compareTo);
  const stats = useCampaignStats(campaign.id, {
    platformId: filters.platformId || undefined, accountId: filters.accountId || undefined,
    ...(ranged ? { from: filters.from, to: filters.to } : {}), ...(comparing ? { compareFrom: filters.compareFrom, compareTo: filters.compareTo } : {}),
  });
  const platforms = [...new Map([
    ...campaign.accounts.map((account) => [account.platform.id, account.platform.name] as const),
    ...(stats.data?.byPlatform.map((row) => [row.id, row.name] as const) ?? []),
  ])];

  const today = todayKey();
  const upTo = campaign.endDate < today ? campaign.endDate : today;
  const lastDays = (days: number) => {
    const start = shiftDay(upTo, 1 - days);
    set({ from: start < campaign.startDate ? campaign.startDate : start, to: upTo < campaign.startDate ? campaign.startDate : upTo });
  };
  const comparePrevious = () => {
    const current = ranged ? { from: filters.from, to: filters.to } : { from: shiftDay(upTo, -6), to: upTo };
    const before = previousRange(current);
    set({ ...current, compareFrom: before.from, compareTo: before.to });
  };

  const totals = stats.data?.totals;
  const reach = campaign.kpis.find((kpi) => kpi.metric === 'REACH');

  return (
    <div className="space-y-5">
      <Card className="no-print">
        <CardBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Input label="من" type="date" min={campaign.startDate} max={filters.to || campaign.endDate} value={filters.from} onChange={(event) => set({ from: event.target.value })} />
            <Input label="إلى" type="date" min={filters.from || campaign.startDate} max={campaign.endDate} value={filters.to} onChange={(event) => set({ to: event.target.value })} />
            <Select label="المنصة" value={filters.platformId} onChange={(event) => set({ platformId: event.target.value })}>
              <option value="">كلّ المنصات</option>{platforms.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </Select>
            <Select label="الحساب" value={filters.accountId} onChange={(event) => set({ accountId: event.target.value })}>
              <option value="">كلّ الحسابات</option>{campaign.accounts.map((account) => <option key={account.id} value={account.id}>{account.name} — {account.platform.name}</option>)}
            </Select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => lastDays(7)}>آخر 7 أيام</Button>
            <Button size="sm" variant="secondary" onClick={() => lastDays(30)}>آخر 30 يوماً</Button>
            <Button size="sm" variant="secondary" onClick={comparePrevious}>مقارنة بالفترة السابقة</Button>
            {Object.values(filters).some(Boolean) && <Button size="sm" variant="ghost" onClick={() => setFilters(EMPTY)}>كامل الحملة</Button>}
          </div>
          {(filters.compareFrom || filters.compareTo) && (
            <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2 xl:grid-cols-4">
              <Input label="فترة المقارنة من" type="date" max={filters.compareTo || undefined} value={filters.compareFrom} onChange={(event) => set({ compareFrom: event.target.value })} />
              <Input label="إلى" type="date" min={filters.compareFrom || undefined} value={filters.compareTo} onChange={(event) => set({ compareTo: event.target.value })} />
            </div>
          )}
        </CardBody>
      </Card>

      {stats.isPending ? <SkeletonCards count={8} /> : stats.isError ? (
        <Card><ErrorState description={errorText(stats.error)} action={<Button variant="secondary" onClick={() => stats.refetch()}>إعادة المحاولة</Button>} /></Card>
      ) : totals && (
        <>
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <Info className="h-3.5 w-3.5" aria-hidden />
            <span>المصدر: المنشورات المعتمدة في الحملة كما استُخرجت من المنصات.</span>
            <span>الفترة: {ranged ? `${formatDate(filters.from)} – ${formatDate(filters.to)}` : 'كامل الحملة'}.</span>
            <span>آخر تحديث للأرقام: {totals.lastUpdatedAt ? formatDateTime(totals.lastUpdatedAt) : '—'}.</span>
          </p>
          <StatGrid count={6}>
            <StatCard label="المنشورات" value={totals.posts} icon={METRIC_ICONS.posts} />
            <StatCard label="المواد الأصلية" value={totals.originals} icon={Shapes} hint={`مرات النشر: ${formatNumber(totals.posts)}`} />
            <StatCard label="الحسابات المشاركة" value={totals.accounts} icon={METRIC_ICONS.accounts} />
            <StatCard label="المشاهدات المعلنة" value={totals.views ?? MISSING} compact icon={METRIC_ICONS.views} hint={totals.viewsReported < totals.posts ? `بلا مشاهدات معلنة: ${formatNumber(totals.posts - totals.viewsReported)} منشوراً` : undefined} />
            <StatCard label="التفاعل" value={totals.engagement ?? MISSING} compact icon={METRIC_ICONS.engagement} />
            <StatCard label="الوصول" value={reach?.value ?? MISSING} compact icon={METRIC_ICONS.views} hint={reach?.value != null ? `للحملة كلّها · ${reach.source}` : 'لا ترسله المنصات، ويُدخل يدوياً في المؤشرات'} />
          </StatGrid>

          {stats.data.comparison && comparing && (
            <Card>
              <CardHeader
                title="مقارنة فترتين"
                description={`${ranged ? `${formatDate(filters.from)} – ${formatDate(filters.to)}` : 'كامل الحملة'} مقابل ${formatDate(filters.compareFrom)} – ${formatDate(filters.compareTo)}`}
              />
              {filters.compareTo < campaign.startDate && <CardBody className="pb-0"><Alert tone="info" title="فترة المقارنة قبل بداية الحملة">لا منشورات للحملة فيها، فلا تُحسب نسبة تغيّر.</Alert></CardBody>}
              <TableWrapper>
                <Table>
                  <THead><TR><TH>المؤشر</TH><TH>الفترة المختارة</TH><TH>فترة المقارنة</TH><TH>التغيّر</TH></TR></THead>
                  <TBody>
                    {COMPARED.map((metric) => {
                      const now = metricValue(metric, totals);
                      const before = metricValue(metric, stats.data.comparison!);
                      const change = changePercent(before, now);
                      return (
                        <TR key={metric}>
                          <TD className="font-medium">{CAMPAIGN_METRICS[metric].label}</TD><TD className="num text-end font-bold">{metricText(now)}</TD><TD className="num text-end">{metricText(before)}</TD>
                          <TD>{change === null ? <span className="text-xs text-muted-foreground">لا تُحسب</span> : (
                            <span className={cn('num inline-flex items-center gap-1 text-sm font-semibold', change > 0 ? 'text-success' : change < 0 ? 'text-danger' : 'text-muted-foreground')}>
                              {change > 0 ? <ArrowUp className="h-3.5 w-3.5" aria-label="زيادة" /> : change < 0 ? <ArrowDown className="h-3.5 w-3.5" aria-label="انخفاض" /> : null}{formatPercent(Math.abs(change))}
                            </span>
                          )}</TD>
                        </TR>
                      );
                    })}
                  </TBody>
                </Table>
              </TableWrapper>
            </Card>
          )}

          <Card>
            <CardHeader title="المستهدف مقابل المتحقق" description="على كامل الحملة، ولا يتغيّر بالفلاتر أعلاه." />
            <KpiTable campaign={campaign} canManage={canManage} />
          </Card>

          <ChartFrame
            title="تطوّر الأداء" description={series === 'views' ? 'بحسب يوم نشر المنشور. اليوم الذي بلا عمود لم تُعلَن مشاهداته.' : 'بحسب يوم نشر المنشور بتوقيت المنصة.'} isEmpty={stats.data.series.length === 0} height="auto"
            action={<Segmented size="sm" label="المؤشر" value={series} onChange={setSeries} options={(Object.keys(SERIES) as Series[]).map((value) => ({ value, label: SERIES[value] }))} />}
          >
            <TimeBars data={stats.data.series.map((row) => ({ ...row }))} bucket="day" series={[{ key: series, label: SERIES[series], color: 'var(--chart-1)' }]} />
          </ChartFrame>

          <div className="grid gap-5 lg:grid-cols-2">
            <ChartFrame title="الإعجابات والتعليقات والمشاركات" isEmpty={totals.engagement === null} emptyMessage="لم تُعلن المنصات أرقام التفاعل" height="auto">
              <RankedBars rows={[
                { key: 'likes', label: 'الإعجابات', value: totals.likes, color: 'var(--chart-1)' }, { key: 'comments', label: 'التعليقات', value: totals.comments, color: 'var(--chart-2)' },
                { key: 'shares', label: 'المشاركات', value: totals.shares, color: 'var(--chart-3)' }, { key: 'saves', label: 'الحفظ', value: totals.saves, color: 'var(--chart-4)' },
              ].flatMap((row) => (row.value === null ? [] : [{ ...row, value: row.value }]))} />
            </ChartFrame>
            <ChartFrame title="المواد الأصلية ومرات النشر" description={totals.originals > 0 ? `متوسط نشر المادة الواحدة: ${formatNumber(Math.round((totals.posts / totals.originals) * 10) / 10)} مرة` : undefined} isEmpty={totals.posts === 0} height="auto">
              <RankedBars rows={[{ key: 'originals', label: 'المواد الأصلية', value: totals.originals, color: 'var(--chart-2)' }, { key: 'posts', label: 'مرات النشر', value: totals.posts, color: 'var(--chart-1)' }]} />
            </ChartFrame>
            <ChartFrame title="التفاعل حسب المنصة" isEmpty={stats.data.byPlatform.every((row) => row.engagement === null)} height="auto">
              <RankedBars unit="تفاعلاً" rows={stats.data.byPlatform.filter((row) => row.engagement !== null).map((row) => ({ key: row.id, label: row.name, value: row.engagement!, swatch: <PlatformMark code={row.platformCode} className="h-5 w-5" /> }))} />
            </ChartFrame>
            <ChartFrame title="أعلى الحسابات تفاعلاً" isEmpty={stats.data.byAccount.every((row) => row.engagement === null)} height="auto">
              <RankedBars unit="تفاعلاً" color="var(--chart-2)" rows={stats.data.byAccount.filter((row) => row.engagement !== null).slice(0, 10).map((row) => ({ key: row.id, label: row.name, value: row.engagement! }))} />
            </ChartFrame>
          </div>

          {!ranged && stats.data.history.length > 1 && (
            <ChartFrame title="نموّ تفاعل الحملة" description="المجموع كما قُرئ في نهاية كلّ يوم، لا بحسب يوم النشر." height="auto">
              <TimeArea data={stats.data.history} dataKey="engagement" label="التفاعل التراكمي" bucket="day" />
            </ChartFrame>
          )}

          {stats.data.topPosts.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-lg font-bold text-heading">أفضل المنشورات</h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{stats.data.topPosts.map((post) => <PostCard key={post.id} post={post} variant="cinematic" />)}</div>
            </section>
          )}

          <details className="rounded-card border border-border bg-surface px-5 py-4 text-sm">
            <summary className="cursor-pointer font-semibold text-heading">كيف تُحسب هذه الأرقام؟</summary>
            <dl className="mt-3 space-y-3">
              {Object.entries(CAMPAIGN_METRICS).filter(([key]) => key !== 'CUSTOM').map(([key, metric]) => (
                <div key={key}><dt className="font-semibold">{metric.label}</dt><dd className="text-muted-foreground">{metric.formula}</dd></div>
              ))}
              <div><dt className="font-semibold">غير متاح</dt><dd className="text-muted-foreground">لم ترسل المنصة هذا الرقم. وهو غير الصفر، فلا يدخل في أيّ مجموع أو نسبة.</dd></div>
            </dl>
          </details>
        </>
      )}
    </div>
  );
}
