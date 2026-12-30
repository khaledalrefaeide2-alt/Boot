'use client';

import { useState } from 'react';
import { Megaphone, Search } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { LinkButton } from '@/components/ui/link-button';
import { Modal } from '@/components/ui/modal';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { api } from '@/lib/api-client';
import { useCan } from '@/lib/auth/permissions-client';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { CAMPAIGN_STATUS } from '@/lib/domain/campaigns';
import { cn, formatNumber } from '@/lib/utils';
import type { LinkResult } from '@/lib/campaigns/linking';
import { errorText, useCampaignMutation, useCampaignOptions } from './shared';

type Outcome = { result: LinkResult; campaign: { id: string; name: string } };

/** ما حدث لكلّ منشور — ولا يُطوى «موجود من قبل» في «أُضيف» */
function outcomeLines({ linked, approved, already, notFound }: LinkResult): string[] {
  return [
    linked > 0 && `أُضيف: ${formatNumber(linked)}`,
    approved > 0 && `اعتُمد من قائمة المراجعة: ${formatNumber(approved)}`,
    already > 0 && `موجود في الحملة من قبل: ${formatNumber(already)}`,
    notFound > 0 && `لم يعد متاحاً: ${formatNumber(notFound)}`,
  ].filter((line): line is string => Boolean(line));
}

export function AddToCampaignDialog({ postIds, onClose, onDone }: { postIds: string[]; onClose: () => void; onDone?: () => void }) {
  const options = useCampaignOptions();
  const canManage = useCan(PERMISSIONS.CAMPAIGNS_MANAGE);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const link = useCampaignMutation(
    (input: { postIds: string[]; restoreExcluded: boolean }) => api.post<Outcome>(`/api/campaigns/${selected}/posts`, input),
    { failure: 'تعذّرت الإضافة', onSuccess: (data) => { setOutcome(data); onDone?.(); } },
  );

  const campaigns = options.data?.campaigns ?? [];
  const shown = campaigns.filter((campaign) => campaign.name.includes(query.trim()));
  const excluded = outcome?.result.excluded ?? [];

  return (
    <Modal
      open
      onClose={onClose}
      title="إضافة إلى حملة"
      description={postIds.length === 1 ? 'منشور واحد' : `عدد المنشورات المختارة: ${formatNumber(postIds.length)}`}
      footer={
        outcome ? (
          <>
            <Button variant="secondary" onClick={onClose}>إغلاق</Button>
            <LinkButton href={`/campaigns/${outcome.campaign.id}?tab=posts`}>فتح الحملة</LinkButton>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>إلغاء</Button>
            <Button disabled={!selected} loading={link.isPending} onClick={() => link.mutate({ postIds, restoreExcluded: false })}>إضافة</Button>
          </>
        )
      }
    >
      {outcome ? (
        <div className="space-y-4">
          <Alert tone={excluded.length > 0 ? 'warning' : 'success'} title={`حملة «${outcome.campaign.name}»`}>
            {outcomeLines(outcome.result).map((line) => <p key={line}>{line}</p>)}
            {excluded.length > 0 && (
              <p>استُبعد من الحملة سابقاً ولم يُضف: {formatNumber(excluded.length)}. الاستبعاد قرار سابق، فإعادته تحتاج تأكيداً.</p>
            )}
          </Alert>
          {excluded.length > 0 && (
            <Button variant="secondary" loading={link.isPending} onClick={() => link.mutate({ postIds: excluded, restoreExcluded: true })}>
              إعادة المستبعد واعتماده
            </Button>
          )}
        </div>
      ) : options.isPending ? (
        <LoadingState />
      ) : options.isError ? (
        <ErrorState description={errorText(options.error)} />
      ) : campaigns.length === 0 ? (
        <EmptyState
          icon={Megaphone} title="لا حملات بعد" description="أنشئ حملة أولاً، ثم أضف إليها المنشورات."
          action={canManage && <LinkButton href="/campaigns/new">إنشاء حملة</LinkButton>}
        />
      ) : (
        <div className="space-y-3">
          {campaigns.length > 6 && (
            <Input icon={Search} type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="البحث في الحملات" placeholder="ابحث باسم الحملة…" />
          )}
          <fieldset className="space-y-2">
            <legend className="sr-only">الحملة</legend>
            {shown.map((campaign) => (
              <label
                key={campaign.id}
                className={cn(
                  'flex min-h-control cursor-pointer items-center gap-3 rounded-control border px-3 py-2 text-sm transition-colors',
                  selected === campaign.id ? 'border-primary bg-primary-soft' : 'border-border hover:bg-surface-2',
                )}
              >
                <input type="radio" name="campaign" value={campaign.id} checked={selected === campaign.id} onChange={() => setSelected(campaign.id)} className="h-4 w-4 accent-[var(--primary)]" />
                <span className="min-w-0 flex-1 truncate font-medium">{campaign.name}</span>
                <Badge size="sm" tone={CAMPAIGN_STATUS[campaign.status].tone}>{CAMPAIGN_STATUS[campaign.status].label}</Badge>
              </label>
            ))}
            {shown.length === 0 && <p className="text-sm text-muted-foreground">لا حملة بهذا الاسم.</p>}
          </fieldset>
        </div>
      )}
    </Modal>
  );
}

/** زرّ الإضافة في صفحة المنشور */
export function AddToCampaignButton({ postId }: { postId: string }) {
  const [open, setOpen] = useState(false);
  const [close] = useState(() => () => setOpen(false));
  if (!useCan(PERMISSIONS.CAMPAIGNS_LINK)) return null;
  return (
    <>
      <Button variant="secondary" startIcon={<Megaphone aria-hidden />} onClick={() => setOpen(true)}>إضافة إلى حملة</Button>
      {open && <AddToCampaignDialog postIds={[postId]} onClose={close} />}
    </>
  );
}
