'use client';

import { useCallback, useState } from 'react';
import { Target } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { LinkButton } from '@/components/ui/link-button';
import { Modal } from '@/components/ui/modal';
import { EmptyState } from '@/components/ui/states';
import { Table, TableWrapper, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { api } from '@/lib/api-client';
import { CAMPAIGN_METRICS } from '@/lib/domain/campaigns';
import { formatDateTime, formatNumber, formatPercent } from '@/lib/utils';
import type { CampaignDetail } from '@/lib/campaigns/service';
import { MISSING, ProgressBar, useCampaignMutation } from './shared';

type Kpi = CampaignDetail['kpis'][number];

/** المستهدف مقابل المتحقق — ولكلّ قيمةٍ مصدرُها وآخر تحديثها ومعادلتها */
export function KpiTable({ campaign, canManage }: { campaign: CampaignDetail; canManage: boolean }) {
  const [editing, setEditing] = useState<Kpi | null>(null);
  const close = useCallback(() => setEditing(null), []);
  if (campaign.kpis.length === 0) {
    return <EmptyState icon={Target} title="لا مؤشرات مستهدفة" description="حدّد المستهدف من تعديل الحملة لتُقاس نسبة تحقّقه." action={canManage && <LinkButton href={`/campaigns/${campaign.id}/edit`} variant="secondary">تحديد المؤشرات</LinkButton>} />;
  }
  return (
    <>
      <TableWrapper>
        <Table>
          <THead><TR><TH>المؤشر</TH><TH>المتحقق</TH><TH>المستهدف</TH><TH>نسبة التحقق</TH><TH>المصدر وآخر تحديث</TH>{canManage && <TH>الإجراء</TH>}</TR></THead>
          <TBody>
            {campaign.kpis.map((kpi) => (
              <TR key={kpi.id}>
                <TD className="min-w-44"><span className="font-medium">{kpi.label}</span><p className="mt-0.5 max-w-md whitespace-normal text-xs text-muted-foreground">{kpi.formula}</p></TD>
                <TD className="num text-end whitespace-nowrap font-bold">{kpi.value === null ? <span className="font-normal text-muted-foreground">{MISSING}</span> : formatNumber(Math.round(kpi.value * 10) / 10)}</TD>
                <TD className="whitespace-nowrap"><span className="num">{formatNumber(kpi.target)}</span> <span className="text-xs text-muted-foreground">{kpi.unit}</span></TD>
                <TD className="min-w-36">
                  {kpi.percent === null ? <span className="text-xs text-muted-foreground">لا تُحسب</span> : (
                    <div className="space-y-1"><span className="num text-sm font-bold">{formatPercent(kpi.percent)}</span><ProgressBar percent={kpi.percent} label={`تحقّق ${kpi.label}`} /></div>
                  )}
                </TD>
                <TD className="min-w-40 text-xs text-muted-foreground">{kpi.source}{kpi.updatedAt && <span className="block">{formatDateTime(kpi.updatedAt)}</span>}</TD>
                {canManage && <TD>{CAMPAIGN_METRICS[kpi.metric].manual && <Button size="sm" variant="secondary" onClick={() => setEditing(kpi)}>إدخال القيمة</Button>}</TD>}
              </TR>
            ))}
          </TBody>
        </Table>
      </TableWrapper>
      {editing && <ManualValue campaignId={campaign.id} kpi={editing} onClose={close} />}
    </>
  );
}

function ManualValue({ campaignId, kpi, onClose }: { campaignId: string; kpi: Kpi; onClose: () => void }) {
  const [value, setValue] = useState(kpi.manualValue === null ? '' : String(kpi.manualValue));
  const [source, setSource] = useState(kpi.manualSource ?? '');
  const save = useCampaignMutation(
    () => api.patch(`/api/campaigns/${campaignId}/kpis`, { kpiId: kpi.id, value: value.trim() === '' ? null : Number(value), source }),
    { success: 'حُدّثت قيمة المؤشر', failure: 'لم تُحفظ القيمة', onSuccess: onClose },
  );
  return (
    <Modal
      open onClose={onClose} size="sm" title={kpi.label} description={kpi.formula}
      footer={<><Button variant="secondary" onClick={onClose}>إلغاء</Button><Button type="submit" form="kpi-form" loading={save.isPending}>حفظ</Button></>}
    >
      <form id="kpi-form" className="space-y-4" onSubmit={(event) => { event.preventDefault(); save.mutate(undefined); }}>
        <Input label="القيمة" type="number" min={0} step="any" dir="ltr" value={value} onChange={(event) => setValue(event.target.value)} hint="اتركها فارغة إن لم تكن متاحة، فلا تُحسب صفراً." />
        <Input label="المصدر" required={value.trim() !== ''} maxLength={200} value={source} onChange={(event) => setSource(event.target.value)} placeholder="مثال: إحصاءات صفحة الوزارة في Meta" />
      </form>
    </Modal>
  );
}
