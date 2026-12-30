'use client';

import { UsersRound } from 'lucide-react';
import { PlatformMark } from '@/components/charts/platform-share';
import { AccountAvatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { LinkButton } from '@/components/ui/link-button';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TableWrapper, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { ACCOUNT_ROLE, EMPTY_TOTALS } from '@/lib/domain/campaigns';
import { formatNumber, formatPublishedAt } from '@/lib/utils';
import type { CampaignDetail } from '@/lib/campaigns/service';
import { errorText, metricText } from '../shared';
import { useCampaignStats } from '../use-stats';

export function AccountsTab({ campaign, canManage }: { campaign: CampaignDetail; canManage: boolean }) {
  const stats = useCampaignStats(campaign.id);
  if (stats.isPending) return <Card><SkeletonRows rows={6} /></Card>;
  if (stats.isError) return <Card><ErrorState description={errorText(stats.error)} /></Card>;

  const numbers = new Map(stats.data.byAccount.map((row) => [row.id, row]));
  const chosen = new Set(campaign.accounts.map((account) => account.id));
  const rows = [
    ...campaign.accounts.map((account) => ({ ...account, totals: numbers.get(account.id) ?? EMPTY_TOTALS, role: ACCOUNT_ROLE[account.role] as string | null })),
    // حسابٌ له منشورٌ أُضيف يدوياً وليس في قائمة الحملة: يُعرض ولا يُخفى
    ...stats.data.byAccount.filter((row) => !chosen.has(row.id)).map((row) => ({
      id: row.id, name: row.name, avatarUrl: null, avatarKey: null, lastExtractedAt: null, platform: { name: row.platformName, code: row.platformCode }, totals: row, role: null,
    })),
  ].sort((a, b) => (b.totals.engagement ?? -1) - (a.totals.engagement ?? -1) || b.totals.posts - a.totals.posts);

  return (
    <div className="space-y-5">
      {stats.data.byPlatform.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {stats.data.byPlatform.map((row) => (
            <Card key={row.id}>
              <CardBody className="space-y-3">
                <div className="flex items-center gap-3"><PlatformMark code={row.platformCode} /><h3 className="font-bold text-heading">{row.name}</h3></div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  {[['المنشورات', row.posts], ['الحسابات', row.accounts], ['التفاعل', row.engagement], ['المشاهدات', row.views]].map(([label, value]) => (
                    <div key={label as string}><dt className="text-muted-foreground">{label}</dt><dd className="text-sm font-bold"><span className="num">{metricText(value as number | null)}</span></dd></div>
                  ))}
                </dl>
              </CardBody>
            </Card>
          ))}
        </div>
      )}
      <Card>
        <CardHeader
          title="حسابات الحملة" description="الأرقام من المنشورات المعتمدة في الحملة وحدها."
          action={canManage && <LinkButton href={`/campaigns/${campaign.id}/edit`} variant="secondary" size="sm">تعديل الحسابات</LinkButton>}
        />
        {rows.length === 0 ? <EmptyState icon={UsersRound} title="لا حسابات محددة" description="الربط التلقائي يشمل كلّ الحسابات المتاحة، وتظهر هنا عند ربط منشوراتها." /> : (
          <TableWrapper>
            <Table>
              <THead><TR><TH>الحساب</TH><TH>المنصة</TH><TH>الدور</TH><TH>المنشورات</TH><TH>المواد الأصلية</TH><TH>التفاعل</TH><TH>المشاهدات</TH><TH>آخر استخراج</TH></TR></THead>
              <TBody>
                {rows.map((row) => (
                  <TR key={row.id}>
                    <TD className="min-w-52"><span className="flex items-center gap-2.5"><AccountAvatar size="sm" name={row.name} src={row.avatarUrl} mediaKey={row.avatarKey} /><span className="font-medium">{row.name}</span></span></TD>
                    <TD className="text-xs">{row.platform.name}</TD>
                    <TD>{row.role ? <Badge size="sm" tone={row.role === ACCOUNT_ROLE.OFFICIAL ? 'primary' : 'info'}>{row.role}</Badge> : <Badge size="sm">خارج القائمة</Badge>}</TD>
                    <TD className="num text-end">{formatNumber(row.totals.posts)}</TD>
                    <TD className="num text-end">{formatNumber(row.totals.originals)}</TD>
                    <TD className="num text-end font-semibold">{row.totals.posts === 0 ? '—' : metricText(row.totals.engagement)}</TD>
                    <TD className="num text-end">{row.totals.posts === 0 ? '—' : metricText(row.totals.views)}</TD>
                    <TD className="whitespace-nowrap text-xs text-muted-foreground">{row.lastExtractedAt ? formatPublishedAt(row.lastExtractedAt) : '—'}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrapper>
        )}
      </Card>
    </div>
  );
}
