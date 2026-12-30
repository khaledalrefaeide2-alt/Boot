'use client';

import { useDeferredValue, useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Archive, ArchiveRestore, CalendarRange, CheckCheck, Eye, Flame, Megaphone, Newspaper, NotebookPen, Pencil, Plus, Search, UsersRound } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';
import { CampaignCover, errorText, metricText, MISSING, Period, ProgressBar, useCampaignMutation } from '@/components/campaigns/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/button-group';
import { Card, CardBody } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/field';
import { LinkButton } from '@/components/ui/link-button';
import { ConfirmDialog } from '@/components/ui/modal';
import { EmptyState, ErrorState, SkeletonCards } from '@/components/ui/states';
import { METRIC_ICONS, StatCard, StatGrid } from '@/components/ui/stat-card';
import { api, buildQuery } from '@/lib/api-client';
import { CAMPAIGN_STATUS, PROGRESS_FORMULA, type CampaignStatus, type CampaignTotals } from '@/lib/domain/campaigns';
import { formatCompactNumber, formatNumber, formatPercent } from '@/lib/utils';
import type { CampaignCard } from '@/lib/campaigns/service';

interface CampaignsResponse {
  campaigns: CampaignCard[];
  summary: CampaignTotals & { active: number; planning: number; completed: number; shared: number };
  departments: string[];
}

const EMPTY = { q: '', department: '', from: '', to: '' };

export function CampaignsClient({ canManage }: { canManage: boolean }) {
  const [filters, setFilters] = useState(EMPTY);
  const [status, setStatus] = useState<CampaignStatus | 'ALL' | 'ARCHIVED'>('ALL');
  const [target, setTarget] = useState<CampaignCard | null>(null);
  const q = useDeferredValue(filters.q);
  const set = (patch: Partial<typeof EMPTY>) => setFilters((current) => ({ ...current, ...patch }));

  const params = {
    ...filters, q, status: status === 'ALL' || status === 'ARCHIVED' ? undefined : status, archived: status === 'ARCHIVED' ? 'true' : undefined,
  };
  const query = useQuery({
    queryKey: ['campaigns', 'list', params],
    queryFn: () => api.get<CampaignsResponse>(buildQuery('/api/campaigns', params)),
    placeholderData: keepPreviousData,
  });
  const archive = useCampaignMutation(
    ({ id, archived }: CampaignCard) => api.post(`/api/campaigns/${id}/archive`, { archived: !archived }),
    { success: (_data, campaign) => (campaign.archived ? 'استُعيدت الحملة' : 'أُرشفت الحملة'), onSuccess: () => setTarget(null) },
  );

  const summary = query.data?.summary;
  const campaigns = query.data?.campaigns ?? [];
  const filtered = status !== 'ALL' || Object.values(filters).some(Boolean);
  const createButton = canManage && (
    <LinkButton href="/campaigns/new"><Plus aria-hidden />حملة جديدة</LinkButton>
  );

  return (
    <>
      <PageHeader scenic eyebrow="الرصد الإعلامي" title="الحملات الإعلامية" description="أهداف كلّ حملة ومنشوراتها وأداؤها في مكان واحد." action={createButton} />

      {summary ? (
        <StatGrid count={6} className="mb-4">
          <StatCard label="حملات نشطة" value={summary.active} icon={Megaphone} tint="mint" />
          <StatCard label="قيد التخطيط" value={summary.planning} icon={NotebookPen} tint="sky" />
          <StatCard label="مكتملة" value={summary.completed} icon={CheckCheck} tint="violet" />
          <StatCard
            label="منشورات الحملات" value={summary.posts} icon={METRIC_ICONS.posts}
            hint={summary.shared > 0 ? `منها ${formatNumber(summary.shared)} في أكثر من حملة، وعُدّ مرة واحدة` : undefined}
          />
          <StatCard label="المشاهدات المعلنة" value={summary.views ?? MISSING} icon={METRIC_ICONS.views} compact />
          <StatCard label="التفاعل" value={summary.engagement ?? MISSING} icon={METRIC_ICONS.engagement} compact />
        </StatGrid>
      ) : query.isPending && <SkeletonCards count={4} className="mb-4" />}

      <Card className="mb-5 no-print">
        <CardBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[2fr_1.4fr_1fr_1fr_auto] xl:items-end">
            <Input label="بحث" type="search" icon={Search} value={filters.q} onChange={(event) => set({ q: event.target.value })} placeholder="اسم الحملة أو وصفها أو جهتها" maxLength={100} />
            <Select label="الجهة" value={filters.department} onChange={(event) => set({ department: event.target.value })}>
              <option value="">كلّ الجهات</option>
              {(query.data?.departments ?? []).map((department) => <option key={department}>{department}</option>)}
            </Select>
            <Input label="جارية من" type="date" value={filters.from} max={filters.to || undefined} onChange={(event) => set({ from: event.target.value })} />
            <Input label="إلى" type="date" value={filters.to} min={filters.from || undefined} onChange={(event) => set({ to: event.target.value })} />
            {filtered && <Button variant="ghost" onClick={() => { setFilters(EMPTY); setStatus('ALL'); }}>مسح الفلاتر</Button>}
          </div>
          <Segmented
            variant="pills" label="حالة الحملة" value={status} onChange={setStatus}
            options={[
              { value: 'ALL', label: 'الكل' },
              ...(Object.keys(CAMPAIGN_STATUS) as CampaignStatus[]).map((value) => ({ value, label: CAMPAIGN_STATUS[value].label })),
              { value: 'ARCHIVED', label: 'الأرشيف' },
            ]}
          />
        </CardBody>
      </Card>

      {query.isPending ? (
        <SkeletonCards count={4} />
      ) : query.isError ? (
        <Card><ErrorState description={errorText(query.error)} action={<Button variant="secondary" onClick={() => query.refetch()}>إعادة المحاولة</Button>} /></Card>
      ) : campaigns.length === 0 ? (
        <Card>
          <EmptyState
            icon={Megaphone}
            title={status === 'ARCHIVED' ? 'لا حملات في الأرشيف' : filtered ? 'لا حملة مطابقة' : 'لا حملات بعد'}
            description={filtered ? 'غيّر الفلاتر أو امسحها.' : 'أنشئ حملة وحدّد فترتها وحساباتها ووسومها، فتُربط منشوراتها وتُقاس نتائجها.'}
            action={!filtered && createButton}
          />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {campaigns.map((campaign) => (
            <CampaignTile key={campaign.id} campaign={campaign} canManage={canManage} onArchive={() => setTarget(campaign)} />
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(target)} onClose={() => setTarget(null)} onConfirm={() => target && archive.mutate(target)} loading={archive.isPending} tone="primary"
        title={target?.archived ? 'استعادة الحملة' : 'أرشفة الحملة'}
        message={target?.archived
          ? `ستعود حملة «${target.name}» إلى القائمة ويُستأنف الربط التلقائي إن كانت نشطة.`
          : `ستنتقل حملة «${target?.name ?? ''}» إلى الأرشيف ويتوقف الربط التلقائي. منشوراتها وتقاريرها محفوظة ويمكن استعادتها.`}
        confirmLabel={target?.archived ? 'استعادة' : 'أرشفة'}
      />
    </>
  );
}

function CampaignTile({ campaign, canManage, onArchive }: { campaign: CampaignCard; canManage: boolean; onArchive: () => void }) {
  const status = CAMPAIGN_STATUS[campaign.status];
  const metrics = [
    { label: 'المنشورات', value: formatNumber(campaign.posts), icon: Newspaper },
    { label: 'الحسابات', value: formatNumber(campaign.accounts), icon: UsersRound },
    { label: 'المشاهدات', value: campaign.views === null ? metricText(null) : formatCompactNumber(campaign.views), icon: Eye },
    { label: 'التفاعل', value: campaign.engagement === null ? metricText(null) : formatCompactNumber(campaign.engagement), icon: Flame },
  ];
  return (
    <Card interactive className="flex flex-col overflow-hidden">
      <Link href={`/campaigns/${campaign.id}`} className="relative block aspect-[5/2] overflow-hidden bg-brand-900" tabIndex={-1} aria-hidden>
        <CampaignCover id={campaign.id} coverKey={campaign.coverKey} />
      </Link>
      <div className="flex flex-1 flex-col gap-4 p-5">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={status.tone} size="sm">{status.label}</Badge>
            {campaign.archived && <Badge size="sm">مؤرشفة</Badge>}
            {campaign.pending > 0 && <Badge tone="warning" size="sm">للمراجعة: {formatNumber(campaign.pending)}</Badge>}
          </div>
          <h2 className="text-lg font-bold leading-snug text-heading">
            <Link href={`/campaigns/${campaign.id}`} className="hover:text-primary-text">{campaign.name}</Link>
          </h2>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <CalendarRange className="h-3.5 w-3.5" aria-hidden />
            <Period from={campaign.startDate} to={campaign.endDate} />
          </p>
          {(campaign.department || campaign.manager) && (
            <p className="text-xs text-muted-foreground">{[campaign.department, campaign.manager && `المسؤول: ${campaign.manager}`].filter(Boolean).join(' · ')}</p>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {metrics.map(({ label, value, icon: Icon }) => (
            <div key={label} className="min-w-0">
              <dt className="flex items-center gap-1 text-2xs text-muted-foreground"><Icon className="h-3 w-3" aria-hidden />{label}</dt>
              <dd className="num truncate text-sm font-bold text-heading">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="mt-auto space-y-1.5" title={PROGRESS_FORMULA}>
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">تحقّق الأهداف</span>
            <span className="num font-bold text-heading">
              {campaign.percent !== null ? formatPercent(campaign.percent) : campaign.partial ? 'أرقام حساباتك فقط' : 'بلا قيم مستهدفة'}
            </span>
          </div>
          <ProgressBar percent={campaign.percent} label={`تحقّق أهداف ${campaign.name}`} />
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 no-print">
          <LinkButton href={`/campaigns/${campaign.id}`} variant="secondary" size="sm">فتح الحملة</LinkButton>
          {canManage && !campaign.partial && (
            <>
              {!campaign.archived && (
                <LinkButton href={`/campaigns/${campaign.id}/edit`} variant="ghost" size="sm"><Pencil aria-hidden />تعديل</LinkButton>
              )}
              <Button variant="ghost" size="sm" className="ms-auto" startIcon={campaign.archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />} onClick={onArchive}>
                {campaign.archived ? 'استعادة' : 'أرشفة'}
              </Button>
            </>
          )}
        </div>
      </div>
    </Card>
  );
}
