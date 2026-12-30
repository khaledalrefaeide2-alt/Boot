'use client';

import { useSearchParams } from 'next/navigation';
import { Archive, ArchiveRestore, Pencil } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/button-group';
import { Card } from '@/components/ui/card';
import { LinkButton } from '@/components/ui/link-button';
import { ConfirmDialog } from '@/components/ui/modal';
import { ErrorState, SkeletonCards } from '@/components/ui/states';
import { api } from '@/lib/api-client';
import { useCan } from '@/lib/auth/permissions-client';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { CAMPAIGN_STATUS } from '@/lib/domain/campaigns';
import { formatNumber } from '@/lib/utils';
import { CampaignCover, errorText, Period, useCampaign, useCampaignMutation } from './shared';
import { AccountsTab } from './tabs/accounts-tab';
import { OverviewTab } from './tabs/overview-tab';
import { PerformanceTab } from './tabs/performance-tab';
import { PlanTab } from './tabs/plan-tab';
import { PostsTab } from './tabs/posts-tab';
import { ReportsTab } from './tabs/reports-tab';
import { TasksTab } from './tabs/tasks-tab';

const TABS = {
  overview: 'نظرة عامة', plan: 'خطة العمل', posts: 'المنشورات', accounts: 'الحسابات والمنصات', tasks: 'المهام', performance: 'قياس الأداء', reports: 'التقارير',
} as const;
export type CampaignTab = keyof typeof TABS;
const isTab = (value: string | null): value is CampaignTab => value !== null && value in TABS;

export function CampaignDetailView({ id, userId }: { id: string; userId: string }) {
  const searchParams = useSearchParams();
  const query = useCampaign(id);
  const canManage = useCan(PERMISSIONS.CAMPAIGNS_MANAGE);
  const [confirming, setConfirming] = useState(false);
  const requested = searchParams.get('tab');
  const tab: CampaignTab = isTab(requested) ? requested : 'overview';
  // التبويب في العنوان: يُشارك رابطُه، ويرجع إليه زرّ الرجوع
  const openTab = (next: CampaignTab) => window.history.pushState(null, '', `/campaigns/${id}${next === 'overview' ? '' : `?tab=${next}`}`);

  const archive = useCampaignMutation((archived: boolean) => api.post(`/api/campaigns/${id}/archive`, { archived }), {
    success: (_data, archived) => (archived ? 'أُرشفت الحملة' : 'استُعيدت الحملة'), onSuccess: () => setConfirming(false),
  });

  if (query.isPending) return <SkeletonCards count={4} />;
  if (query.isError) return <Card><ErrorState description={errorText(query.error)} action={<LinkButton href="/campaigns" variant="secondary">كلّ الحملات</LinkButton>} /></Card>;

  const campaign = query.data;
  const editable = canManage && campaign.editable;
  const status = CAMPAIGN_STATUS[campaign.status];

  return (
    <>
      {/* الغلاف في النظرة العامة وحدها: في بقيّة الأقسام يدفع العمل إلى أسفل الشاشة */}
      {tab === 'overview' && (
        <div className="mb-5 aspect-[3/1] max-h-56 w-full overflow-hidden rounded-card bg-brand-900 sm:aspect-[6/1]">
          <CampaignCover id={campaign.id} coverKey={campaign.coverKey} eager />
        </div>
      )}
      <PageHeader
        eyebrow="الحملات الإعلامية" title={campaign.name}
        description={[campaign.department, campaign.manager && `المسؤول: ${campaign.manager.name}`].filter(Boolean).join(' · ') || undefined}
        action={canManage && !campaign.partial && (
          <>
            {editable && <LinkButton href={`/campaigns/${id}/edit`} variant="secondary"><Pencil aria-hidden />تعديل</LinkButton>}
            <Button variant="ghost" startIcon={campaign.archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />} onClick={() => setConfirming(true)}>{campaign.archived ? 'استعادة' : 'أرشفة'}</Button>
          </>
        )}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <Badge tone={status.tone}>{status.label}</Badge>{campaign.archived && <Badge>مؤرشفة</Badge>}<Period from={campaign.startDate} to={campaign.endDate} />
      </div>
      {campaign.partial && (
        <Alert tone="info" title="ضمن الحسابات المتاحة لك" className="mb-4">تشمل الحملة حسابات أخرى خارج صلاحيتك، فالأرقام هنا لحساباتك وحدها ولا تمثّل الحملة كلّها.</Alert>
      )}
      <Segmented
        variant="pills" label="أقسام الحملة" className="mb-5 no-print" value={tab} onChange={openTab}
        options={(Object.keys(TABS) as CampaignTab[]).map((value) => ({ value, label: value === 'posts' && campaign.counts.pending > 0 ? `${TABS.posts} (${formatNumber(campaign.counts.pending)} للمراجعة)` : TABS[value] }))}
      />
      {tab === 'overview' && <OverviewTab campaign={campaign} onTab={openTab} />}
      {tab === 'plan' && <PlanTab campaign={campaign} canManage={editable} />}
      {tab === 'posts' && <PostsTab campaign={campaign} />}
      {tab === 'accounts' && <AccountsTab campaign={campaign} canManage={editable} />}
      {tab === 'tasks' && <TasksTab campaign={campaign} canManage={editable} userId={userId} />}
      {tab === 'performance' && <PerformanceTab campaign={campaign} canManage={editable} />}
      {tab === 'reports' && <ReportsTab campaign={campaign} canManage={editable} />}

      <ConfirmDialog
        open={confirming} onClose={() => setConfirming(false)} onConfirm={() => archive.mutate(!campaign.archived)} loading={archive.isPending} tone="primary"
        title={campaign.archived ? 'استعادة الحملة' : 'أرشفة الحملة'} confirmLabel={campaign.archived ? 'استعادة' : 'أرشفة'}
        message={campaign.archived ? 'ستعود الحملة إلى القائمة ويُستأنف الربط التلقائي إن كانت نشطة.' : 'ستنتقل إلى الأرشيف ويتوقف الربط التلقائي. منشوراتها وتقاريرها محفوظة ويمكن استعادتها.'}
      />
    </>
  );
}
