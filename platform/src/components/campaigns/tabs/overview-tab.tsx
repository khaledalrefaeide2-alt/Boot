'use client';

import { AlertTriangle, CheckCheck, Hourglass, Link2, ListTodo } from 'lucide-react';
import Link from 'next/link';
import { PostCard } from '@/components/posts/post-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { METRIC_ICONS, StatCard, StatGrid } from '@/components/ui/stat-card';
import { SkeletonCards } from '@/components/ui/states';
import { ACCOUNT_ROLE, campaignElapsed, isOverdue, PROGRESS_FORMULA } from '@/lib/domain/campaigns';
import { formatDateTime, formatNumber, formatPercent } from '@/lib/utils';
import type { CampaignDetail } from '@/lib/campaigns/service';
import { MISSING, Period, ProgressBar } from '../shared';
import { useCampaignStats } from '../use-stats';
import type { CampaignTab } from '../campaign-detail';

export function OverviewTab({ campaign, onTab }: { campaign: CampaignDetail; onTab: (tab: CampaignTab) => void }) {
  const stats = useCampaignStats(campaign.id);
  const elapsed = campaignElapsed({ from: campaign.startDate, to: campaign.endDate });
  const late = campaign.tasks.filter((task) => isOverdue(task.dueDate, task.status === 'DONE')).length;
  const done = campaign.tasks.filter((task) => task.status === 'DONE').length;
  const goals = campaign.objectives?.split('\n').map((line) => line.replace(/^[-•*\d.)\s]+/, '').trim()).filter(Boolean) ?? [];
  const alerts = [
    campaign.counts.pending > 0 && { key: 'pending', icon: Hourglass, text: `منشورات تنتظر مراجعتك: ${formatNumber(campaign.counts.pending)}`, action: 'مراجعتها', tab: 'posts' as const },
    campaign.counts.urls > 0 && { key: 'urls', icon: Link2, text: `روابط قيد الاستخراج أو تنتظر الموافقة: ${formatNumber(campaign.counts.urls)}`, action: 'عرضها', tab: 'posts' as const },
    late > 0 && { key: 'late', icon: AlertTriangle, text: `مهام متأخرة: ${formatNumber(late)}`, action: 'عرضها', tab: 'tasks' as const },
  ].filter((item) => item !== false);

  return (
    <div className="space-y-5">
      {stats.data ? (
        <StatGrid count={5}>
          <StatCard label="المنشورات" value={stats.data.totals.posts} icon={METRIC_ICONS.posts} hint={`المواد الأصلية: ${formatNumber(stats.data.totals.originals)}`} />
          <StatCard label="الحسابات المشاركة" value={stats.data.totals.accounts} icon={METRIC_ICONS.accounts} hint={campaign.accounts.length > 0 ? `المختارة للحملة: ${formatNumber(campaign.accounts.length)}` : undefined} />
          <StatCard label="المشاهدات المعلنة" value={stats.data.totals.views ?? MISSING} compact icon={METRIC_ICONS.views} hint={`أعلنتها منشورات عددها ${formatNumber(stats.data.totals.viewsReported)}`} />
          <StatCard label="التفاعل" value={stats.data.totals.engagement ?? MISSING} compact icon={METRIC_ICONS.engagement} />
          <StatCard label="المهام المنجزة" value={campaign.tasks.length === 0 ? '—' : done} icon={ListTodo} hint={campaign.tasks.length === 0 ? undefined : `من أصل ${formatNumber(campaign.tasks.length)}`} />
        </StatGrid>
      ) : stats.isPending && <SkeletonCards count={4} />}

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-5">
          <Card>
            <CardHeader title="عن الحملة" />
            <CardBody className="space-y-4">
              {campaign.description ? <p className="whitespace-pre-line text-sm leading-7">{campaign.description}</p> : <p className="text-sm text-muted-foreground">لا وصف بعد.</p>}
              {goals.length > 0 && (
                <div>
                  <h3 className="mb-2 text-sm font-bold text-heading">الأهداف</h3>
                  <ul className="space-y-1.5">
                    {goals.map((goal) => <li key={goal} className="flex gap-2 text-sm leading-6"><CheckCheck className="mt-1 h-4 w-4 shrink-0 text-primary-text" aria-hidden />{goal}</li>)}
                  </ul>
                </div>
              )}
            </CardBody>
          </Card>
          {alerts.length > 0 && (
            <Card>
              <CardHeader title="يحتاج انتباهك" />
              <ul className="divide-y divide-border">
                {alerts.map(({ key, icon: Icon, text, action, tab }) => (
                  <li key={key} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                    <Icon className="h-4 w-4 shrink-0 text-warning" aria-hidden /><span className="min-w-0 flex-1">{text}</span>
                    <Button size="sm" variant="secondary" onClick={() => onTab(tab)}>{action}</Button>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader title="التقدّم" />
            <CardBody className="space-y-5">
              <div className="space-y-1.5" title={PROGRESS_FORMULA}>
                <div className="flex justify-between text-sm"><span>تحقّق الأهداف</span><span className="num font-bold">{campaign.percent !== null ? formatPercent(campaign.percent) : campaign.partial ? 'لمن يرى كلّ حساباتها' : 'بلا قيم مستهدفة'}</span></div>
                <ProgressBar percent={campaign.percent} label="تحقّق أهداف الحملة" />
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between text-sm"><span>المدة</span><span className="font-bold">{elapsed.label}</span></div>
                <ProgressBar percent={elapsed.percent} label="ما مضى من مدة الحملة" />
              </div>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="بيانات الحملة" />
            <CardBody>
              <dl className="space-y-3 text-sm">
                {([
                  ['الفترة', <Period key="p" from={campaign.startDate} to={campaign.endDate} />],
                  ['الجهة', campaign.department ?? '—'], ['المسؤول', campaign.manager?.name ?? '—'],
                  ['الفرق', campaign.teams.length > 0 ? <span key="t" className="flex flex-wrap justify-end gap-1">{campaign.teams.map((team) => <Badge key={team} size="sm">{team}</Badge>)}</span> : '—'],
                  ['الحسابات', campaign.accounts.length === 0 ? 'كلّ الحسابات المتاحة' : `${ACCOUNT_ROLE.OFFICIAL}: ${formatNumber(campaign.accounts.filter((account) => account.role === 'OFFICIAL').length)} · ${ACCOUNT_ROLE.PARTNER}: ${formatNumber(campaign.accounts.filter((account) => account.role === 'PARTNER').length)}`],
                  ['أنشأها', campaign.createdBy ?? '—'],
                  ['آخر فحص تلقائي', campaign.lastMatchedAt ? formatDateTime(campaign.lastMatchedAt) : 'لم يعمل بعد'],
                ] as const).map(([label, value]) => (
                  <div key={label} className="flex items-start justify-between gap-4"><dt className="shrink-0 text-muted-foreground">{label}</dt><dd className="text-end font-medium">{value}</dd></div>
                ))}
              </dl>
            </CardBody>
          </Card>
        </div>
      </div>

      {stats.data && stats.data.topPosts.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-heading">أبرز المنشورات تفاعلاً</h2>
            <Link href={`/campaigns/${campaign.id}?tab=performance`} onClick={(event) => { event.preventDefault(); onTab('performance'); }} className="text-sm font-semibold text-primary-text hover:underline">قياس الأداء</Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{stats.data.topPosts.slice(0, 3).map((post) => <PostCard key={post.id} post={post} variant="cinematic" />)}</div>
        </section>
      )}
    </div>
  );
}
