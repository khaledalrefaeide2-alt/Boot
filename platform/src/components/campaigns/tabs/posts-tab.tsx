'use client';

import { useCallback, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Ban, CheckCheck, CircleCheck, Link2, Newspaper, RefreshCw, RotateCcw } from 'lucide-react';
import cinema from '@/components/posts/post-cinema.module.css';
import { PostCard, type PostListItemView } from '@/components/posts/post-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/button-group';
import { Card, CardBody } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/field';
import { LinkButton } from '@/components/ui/link-button';
import { ConfirmDialog } from '@/components/ui/modal';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, LoadingState, SkeletonCards } from '@/components/ui/states';
import { Table, TableWrapper, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { api, buildQuery } from '@/lib/api-client';
import { useCan } from '@/lib/auth/permissions-client';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { LINK_METHOD, LINK_STATUS, URL_STATUS, type CampaignLinkMethod, type CampaignLinkStatus, type CampaignUrlStatus } from '@/lib/domain/campaigns';
import { formatDateTime, formatNumber, truncate } from '@/lib/utils';
import type { CampaignDetail } from '@/lib/campaigns/service';
import { LinksDialog } from '../links-dialog';
import { errorText, useCampaignMutation, useCampaignOptions } from '../shared';

interface LinkedPost {
  post: PostListItemView; status: CampaignLinkStatus; method: CampaignLinkMethod; reason: string | null; materialId: string | null;
  linkedAt: string; linkedBy: string | null; decidedAt: string | null; decidedBy: string | null;
}
interface PostsResponse { total: number; page: number; pageSize: number; counts: Record<CampaignLinkStatus, number>; links: LinkedPost[] }
type View = CampaignLinkStatus | 'URLS';

const EMPTY = { q: '', platformId: '', accountId: '', method: '', sort: 'publishedAt' };

export function PostsTab({ campaign }: { campaign: CampaignDetail }) {
  const canLink = useCan(PERMISSIONS.CAMPAIGNS_LINK) && !campaign.archived;
  const [view, setView] = useState<View>(campaign.counts.approved === 0 && campaign.counts.pending > 0 ? 'PENDING' : 'APPROVED');
  const [adding, setAdding] = useState(false);
  const closeAdding = useCallback(() => setAdding(false), []);
  const scan = useCampaignMutation(() => api.post<{ scan: { approved: number; pending: number } }>(`/api/campaigns/${campaign.id}/scan`), {
    success: ({ scan: found }) => (found.approved + found.pending === 0 ? 'اكتمل الفحص ولا منشورات جديدة مطابقة' : `اكتمل الفحص: اعتُمد ${formatNumber(found.approved)}، وللمراجعة ${formatNumber(found.pending)}`),
  });
  const { counts } = campaign;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 no-print">
        <Segmented
          variant="pills" label="حالة المنشورات" className="me-auto" value={view} onChange={setView}
          options={[
            { value: 'APPROVED', label: `المعتمدة (${formatNumber(counts.approved)})` },
            { value: 'PENDING', label: `للمراجعة (${formatNumber(counts.pending)})` },
            { value: 'EXCLUDED', label: `المستبعدة (${formatNumber(counts.excluded)})` },
            ...(canLink ? [{ value: 'URLS' as const, label: `روابط قيد الاستخراج (${formatNumber(counts.urls)})` }] : []),
          ]}
        />
        {canLink && (
          <>
            {campaign.rules.length > 0 && <Button variant="secondary" startIcon={<RefreshCw aria-hidden />} loading={scan.isPending} onClick={() => scan.mutate(undefined)}>فحص تلقائي</Button>}
            <LinkButton href="/posts" variant="secondary"><Newspaper aria-hidden />اختيار من المنشورات</LinkButton>
            <Button startIcon={<Link2 aria-hidden />} onClick={() => setAdding(true)}>روابط أو Excel</Button>
          </>
        )}
      </div>
      {view === 'URLS' ? <UrlQueue campaignId={campaign.id} /> : <PostList key={view} campaign={campaign} status={view} canLink={canLink} />}
      {adding && <LinksDialog campaignId={campaign.id} onClose={closeAdding} />}
    </div>
  );
}

function PostList({ campaign, status, canLink }: { campaign: CampaignDetail; status: CampaignLinkStatus; canLink: boolean }) {
  const [filters, setFilters] = useState(EMPTY);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirm, setConfirm] = useState<{ ids: string[] | null; status: 'APPROVED' | 'EXCLUDED' } | null>(null);
  const set = (patch: Partial<typeof EMPTY>) => { setFilters((current) => ({ ...current, ...patch })); setPage(1); };

  const query = useQuery({
    queryKey: ['campaigns', 'posts', campaign.id, status, filters, page],
    queryFn: () => api.get<PostsResponse>(buildQuery(`/api/campaigns/${campaign.id}/posts`, { ...filters, status, page, pageSize: 24 })),
    placeholderData: keepPreviousData,
  });
  const decide = useCampaignMutation(
    (input: { ids: string[] | null; status: 'APPROVED' | 'EXCLUDED' }) =>
      api.patch<{ updated: number }>(`/api/campaigns/${campaign.id}/posts`, input.ids === null
        ? { allPending: true, status: input.status }
        : { postIds: input.ids, status: input.status, restoreExcluded: status === 'EXCLUDED' }),
    {
      success: ({ updated }, input) => `${input.status === 'APPROVED' ? 'اعتُمد' : 'فُكّ ربط'} ${formatNumber(updated)} منشوراً`,
      onSuccess: () => { setSelected(new Set()); setConfirm(null); },
    },
  );
  const assign = useCampaignMutation(
    ({ postId, materialId }: { postId: string; materialId: string | null }) => api.patch(`/api/campaigns/${campaign.id}/posts`, { postIds: [postId], materialId }),
    { success: 'حُدّثت مادة المنشور' },
  );

  const links = query.data?.links ?? [];
  const platforms = [...new Map(campaign.accounts.map((account) => [account.platform.id, account.platform.name]))];
  const filtered = Object.entries(filters).some(([key, value]) => key !== 'sort' && value !== '');
  const toggle = (post: PostListItemView) => setSelected((current) => { const next = new Set(current); if (!next.delete(post.id)) next.add(post.id); return next; });
  const ids = [...selected];

  return (
    <div className="space-y-4">
      <Card className="no-print">
        <CardBody className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <Input type="search" aria-label="بحث في منشورات الحملة" placeholder="بحث في النص" value={filters.q} onChange={(event) => set({ q: event.target.value })} maxLength={200} />
          <Select aria-label="المنصة" value={filters.platformId} onChange={(event) => set({ platformId: event.target.value })}>
            <option value="">كلّ المنصات</option>{platforms.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
          <Select aria-label="الحساب" value={filters.accountId} onChange={(event) => set({ accountId: event.target.value })}>
            <option value="">كلّ الحسابات</option>{campaign.accounts.map((account) => <option key={account.id} value={account.id}>{account.name} — {account.platform.name}</option>)}
          </Select>
          <Select aria-label="طريقة الربط" value={filters.method} onChange={(event) => set({ method: event.target.value })}>
            <option value="">كلّ طرق الربط</option>{Object.entries(LINK_METHOD).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
          <Select aria-label="الترتيب" value={filters.sort} onChange={(event) => set({ sort: event.target.value })}>
            <option value="publishedAt">الأحدث نشراً</option><option value="engagement">الأعلى تفاعلاً</option><option value="linkedAt">الأحدث ربطاً</option>
          </Select>
        </CardBody>
      </Card>

      {canLink && links.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface px-4 py-3 no-print">
          <p className="me-auto text-sm font-semibold" aria-live="polite">المحدّد: <span className="num">{formatNumber(ids.length)}</span></p>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set([...selected, ...links.map((link) => link.post.id)]))}>تحديد الصفحة</Button>
          {ids.length > 0 && <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>إلغاء التحديد</Button>}
          {status !== 'APPROVED' && (
            <Button size="sm" disabled={ids.length === 0} loading={decide.isPending} startIcon={status === 'EXCLUDED' ? <RotateCcw aria-hidden /> : <CircleCheck aria-hidden />} onClick={() => decide.mutate({ ids, status: 'APPROVED' })}>
              {status === 'EXCLUDED' ? 'إعادة واعتماد' : 'اعتماد المحدّد'}
            </Button>
          )}
          {status !== 'EXCLUDED' && (
            <Button size="sm" variant="secondary" disabled={ids.length === 0} startIcon={<Ban aria-hidden />} onClick={() => setConfirm({ ids, status: 'EXCLUDED' })}>
              {status === 'APPROVED' ? 'فكّ الربط' : 'استبعاد المحدّد'}
            </Button>
          )}
          {status === 'PENDING' && <Button size="sm" variant="secondary" startIcon={<CheckCheck aria-hidden />} onClick={() => setConfirm({ ids: null, status: 'APPROVED' })}>اعتماد الكل</Button>}
        </div>
      )}

      {query.isPending ? <SkeletonCards count={4} /> : query.isError ? (
        <Card><ErrorState description={errorText(query.error)} action={<Button variant="secondary" onClick={() => query.refetch()}>إعادة المحاولة</Button>} /></Card>
      ) : links.length === 0 ? (
        <Card>
          <EmptyState
            icon={Newspaper}
            title={filtered ? 'لا منشور مطابق' : status === 'APPROVED' ? 'لا منشورات معتمدة بعد' : status === 'PENDING' ? 'لا شيء ينتظر المراجعة' : 'لا منشورات مستبعدة'}
            description={status === 'APPROVED' && !filtered ? 'شغّل الفحص التلقائي، أو أضف منشورات من شاشة المنشورات أو بالروابط أو من Excel.' : undefined}
          />
        </Card>
      ) : (
        <>
          <div className={cinema.postGrid}>
            {links.map((link) => (
              <div key={link.post.id} className="flex min-w-0 flex-col gap-2">
                <PostCard post={link.post} variant="cinematic" query={filters.q} selection={canLink ? { selected: selected.has(link.post.id), onToggle: toggle } : undefined} />
                <LinkNote link={link} />
                {canLink && status === 'APPROVED' && campaign.materials.length > 0 && (
                  <Select aria-label={`مادة منشور ${link.post.account.name}`} value={link.materialId ?? ''} onChange={(event) => assign.mutate({ postId: link.post.id, materialId: event.target.value || null })}>
                    <option value="">بلا مادة من الخطة</option>{campaign.materials.map((material) => <option key={material.id} value={material.id}>{material.title}</option>)}
                  </Select>
                )}
              </div>
            ))}
          </div>
          <Pagination page={page} pageSize={24} total={query.data?.total ?? 0} onPageChange={setPage} />
        </>
      )}

      <ConfirmDialog
        open={confirm !== null} onClose={() => setConfirm(null)} onConfirm={() => confirm && decide.mutate(confirm)} loading={decide.isPending} tone="primary"
        title={confirm?.status === 'APPROVED' ? 'اعتماد كلّ المقترحات' : 'فكّ ربط المنشورات'}
        message={confirm?.status === 'APPROVED'
          ? `ستُعتمد كلّ المنشورات المنتظرة (${formatNumber(campaign.counts.pending)}) وتدخل في أرقام الحملة.`
          : `ستخرج المنشورات المحدّدة (${formatNumber(confirm?.ids?.length ?? 0)}) من الحملة ولن يعيدها الربط التلقائي. المنشورات الأصلية باقية في المنصة.`}
        confirmLabel={confirm?.status === 'APPROVED' ? 'اعتماد' : 'فكّ الربط'}
      />
    </div>
  );
}

/** من ربطه ومتى ولماذا — تحت البطاقة لا داخلها: إطار المنشور كما هو في المنصة */
function LinkNote({ link }: { link: LinkedPost }) {
  const decided = link.decidedAt && link.decidedAt !== link.linkedAt;
  return (
    <div className="space-y-1 px-1 text-xs text-muted-foreground">
      <p className="flex flex-wrap items-center gap-1.5">
        <Badge size="sm" tone={LINK_STATUS[link.status].tone}>{LINK_METHOD[link.method]}</Badge>
        {link.reason && <span className="min-w-0">{link.reason}</span>}
      </p>
      <p>
        {link.linkedBy ? `ربطه ${link.linkedBy}` : 'رُبط'} في {formatDateTime(link.linkedAt)}
        {decided && link.status !== 'PENDING' && ` · ${link.status === 'EXCLUDED' ? 'استبعده' : 'اعتمده'} ${link.decidedBy ?? 'القاعدة التلقائية'}`}
      </p>
    </div>
  );
}

interface UrlRow { id: string; url: string; platform: string; accountId: string | null; accountName: string | null; status: CampaignUrlStatus; message: string | null; createdAt: string }

function UrlQueue({ campaignId }: { campaignId: string }) {
  const options = useCampaignOptions();
  const query = useQuery({
    queryKey: ['campaigns', 'urls', campaignId],
    queryFn: () => api.get<{ urls: UrlRow[]; quota: { cap: number; remaining: number } }>(`/api/campaigns/${campaignId}/urls`),
    // ما يُستخرج الآن تتغيّر حالته وحدها، وما لا ينتظر شيئاً لا يُسأل عنه
    refetchInterval: (state) => (state.state.data?.urls.some((row) => row.status === 'QUEUED' || row.status === 'EXTRACTING') ? 15_000 : false),
  });
  const act = useCampaignMutation(
    (input: { action: 'approve' | 'reject'; ids: string[] } | { action: 'assign'; id: string; accountId: string }) =>
      api.patch<{ queued?: number; overCap?: number; rejected?: number }>(`/api/campaigns/${campaignId}/urls`, input),
    {
      success: ({ queued, overCap, rejected }) =>
        queued !== undefined ? `أُرسل ${formatNumber(queued)} إلى الاستخراج${overCap ? `، وبقي ${formatNumber(overCap)} فوق حدّ اليوم` : ''}`
          : rejected !== undefined ? 'رُفض الطلب' : 'حُدّد الحساب',
    },
  );
  if (query.isPending) return <Card><LoadingState /></Card>;
  if (query.isError) return <Card><ErrorState description={errorText(query.error)} /></Card>;
  const { urls, quota } = query.data;
  const canExtract = options.data?.canExtract ?? false;
  const waiting = urls.filter((row) => row.status === 'NEEDS_APPROVAL').map((row) => row.id);

  return (
    <Card>
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <p className="me-auto text-sm text-muted-foreground">المتبقي من حدّ الاستخراج اليومي للحملات: <span className="num font-semibold text-foreground">{formatNumber(quota.remaining)}</span> من <span className="num">{formatNumber(quota.cap)}</span></p>
          {canExtract && waiting.length > 0 && <Button size="sm" loading={act.isPending} onClick={() => act.mutate({ action: 'approve', ids: waiting })}>الموافقة على الكل ({formatNumber(waiting.length)})</Button>}
        </div>
        {urls.length === 0 ? <EmptyState icon={Link2} title="لا روابط بانتظار الاستخراج" description="تظهر هنا الروابط التي أضفتها ولم يكن منشورها في المنصة." /> : (
          <TableWrapper>
            <Table>
              <THead><TR><TH>الرابط</TH><TH>الحساب</TH><TH>الحالة</TH><TH>أُضيف</TH><TH>الإجراء</TH></TR></THead>
              <TBody>
                {urls.map((row) => (
                  <TR key={row.id}>
                    <TD className="max-w-64"><a href={row.url} target="_blank" rel="noopener noreferrer" dir="ltr" className="block truncate text-start text-xs text-primary-text hover:underline">{truncate(row.url, 60)}</a></TD>
                    <TD className="min-w-44 text-xs">
                      {row.status === 'NEEDS_ACCOUNT' ? (
                        <Select aria-label="حساب الرابط" value="" onChange={(event) => event.target.value && act.mutate({ action: 'assign', id: row.id, accountId: event.target.value })}>
                          <option value="">اختر الحساب</option>
                          {options.data?.accounts.filter((account) => (account.platform.code === 'twitter' ? 'x' : account.platform.code) === row.platform).map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                        </Select>
                      ) : row.accountName ?? '—'}
                    </TD>
                    <TD><Badge size="sm" tone={URL_STATUS[row.status].tone}>{URL_STATUS[row.status].label}</Badge>{row.message && <p className="mt-1 max-w-56 text-xs text-muted-foreground">{row.message}</p>}</TD>
                    <TD className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(row.createdAt)}</TD>
                    <TD>
                      <div className="flex gap-2">
                        {canExtract && ['NEEDS_APPROVAL', 'FAILED', 'NOT_FOUND'].includes(row.status) && (
                          <Button size="sm" variant="secondary" onClick={() => act.mutate({ action: 'approve', ids: [row.id] })}>{row.status === 'NEEDS_APPROVAL' ? 'موافقة' : 'إعادة المحاولة'}</Button>
                        )}
                        {['NEEDS_ACCOUNT', 'NEEDS_APPROVAL', 'QUEUED', 'FAILED', 'NOT_FOUND'].includes(row.status) && (
                          <Button size="sm" variant="ghost" onClick={() => act.mutate({ action: 'reject', ids: [row.id] })}>رفض</Button>
                        )}
                      </div>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrapper>
        )}
      </CardBody>
    </Card>
  );
}
