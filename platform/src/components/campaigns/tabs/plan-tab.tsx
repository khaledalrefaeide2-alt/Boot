'use client';

import { useCallback, useState } from 'react';
import { CalendarRange, ExternalLink, Milestone, Package, Pencil, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/modal';
import { RowActions } from '@/components/ui/row-actions';
import { EmptyState } from '@/components/ui/states';
import { Table, TableWrapper, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { api } from '@/lib/api-client';
import { isOverdue, MATERIAL_STATUS } from '@/lib/domain/campaigns';
import { formatDate, formatNumber, safeExternalUrl } from '@/lib/utils';
import type { CampaignDetail } from '@/lib/campaigns/service';
import { PlanDialog, type PlanTarget } from '../plan-dialog';
import { ProgressBar, useCampaignMutation } from '../shared';

export type PlanRemoval = { kind: 'phase' | 'material' | 'task'; id: string; name: string };

/** حذف عنصرٍ من الخطة بتأكيد — تستعمله الخطة والمهام */
export function RemovePlanItem({ campaignId, target, onClose }: { campaignId: string; target: PlanRemoval | null; onClose: () => void }) {
  const remove = useCampaignMutation((item: PlanRemoval) => api.delete(`/api/campaigns/${campaignId}/plan`, { kind: item.kind, id: item.id }), { success: 'حُذف من الخطة', onSuccess: onClose });
  return (
    <ConfirmDialog
      open={target !== null} onClose={onClose} onConfirm={() => target && remove.mutate(target)} loading={remove.isPending}
      title={`حذف «${target?.name ?? ''}»`} confirmLabel="حذف"
      message={target?.kind === 'phase' ? 'تُحذف المرحلة وتبقى موادها ومهامها بلا مرحلة.' : target?.kind === 'material' ? 'تُحذف المادة وتبقى منشوراتها مرتبطة بالحملة.' : 'تُحذف المهمة ونتيجتها. لا يمكن التراجع.'}
    />
  );
}

export function PlanTab({ campaign, canManage }: { campaign: CampaignDetail; canManage: boolean }) {
  const [editing, setEditing] = useState<PlanTarget | null>(null);
  const [removing, setRemoving] = useState<PlanRemoval | null>(null);
  const closeEditor = useCallback(() => setEditing(null), []);
  const phaseName = (id: string | null) => campaign.phases.find((phase) => phase.id === id)?.name ?? '—';

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="مراحل الحملة" action={canManage && <Button size="sm" variant="secondary" startIcon={<Plus aria-hidden />} onClick={() => setEditing({ kind: 'phase' })}>إضافة مرحلة</Button>} />
        <CardBody>
          {campaign.phases.length === 0 ? <EmptyState icon={Milestone} title="لم تُحدّد مراحل بعد" description="قسّم الحملة إلى مراحل، ثم اربط بها المهام والمواد." /> : (
            <ol className="space-y-3">
              {campaign.phases.map((phase, index) => {
                const tasks = campaign.tasks.filter((task) => task.phaseId === phase.id);
                const done = tasks.filter((task) => task.status === 'DONE').length;
                return (
                  <li key={phase.id} className="flex flex-wrap items-start gap-4 rounded-card border border-border p-4">
                    <span className="num grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary-soft text-sm font-bold text-primary-soft-foreground">{index + 1}</span>
                    <div className="min-w-48 flex-1 space-y-2">
                      <h3 className="font-bold text-heading">{phase.name}</h3>
                      {(phase.startDate || phase.endDate) && (
                        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <CalendarRange className="h-3.5 w-3.5" aria-hidden />{phase.startDate ? formatDate(phase.startDate) : '…'} – {phase.endDate ? formatDate(phase.endDate) : '…'}
                        </p>
                      )}
                      {phase.description && <p className="whitespace-pre-line text-sm text-muted-foreground">{phase.description}</p>}
                      {tasks.length > 0 && (
                        <div className="max-w-sm space-y-1">
                          <p className="text-xs text-muted-foreground">المهام المنجزة: <span className="num">{formatNumber(done)}</span> من <span className="num">{formatNumber(tasks.length)}</span></p>
                          <ProgressBar percent={(done / tasks.length) * 100} label={`مهام ${phase.name}`} />
                        </div>
                      )}
                    </div>
                    {canManage && (
                      <RowActions actions={[
                        { key: 'edit', label: 'تعديل', icon: <Pencil aria-hidden />, variant: 'ghost', onSelect: () => setEditing({ kind: 'phase', item: phase }) },
                        { key: 'remove', label: 'حذف', icon: <Trash2 aria-hidden />, variant: 'ghost', tone: 'danger', onSelect: () => setRemoving({ kind: 'phase', id: phase.id, name: phase.name }) },
                      ]} />
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="المواد المطلوبة" description="تُنسب إليها المنشورات من تبويب «المنشورات»، فتُحسب المواد الأصلية بدقة."
          action={canManage && <Button size="sm" variant="secondary" startIcon={<Plus aria-hidden />} onClick={() => setEditing({ kind: 'material' })}>إضافة مادة</Button>}
        />
        {campaign.materials.length === 0 ? <EmptyState icon={Package} title="لا مواد في الخطة بعد" /> : (
          <TableWrapper>
            <Table>
              <THead><TR><TH>المادة</TH><TH>النوع</TH><TH>الحالة</TH><TH>المرحلة</TH><TH>المكلَّف</TH><TH>الموعد</TH><TH>منشوراتها</TH>{canManage && <TH>الإجراء</TH>}</TR></THead>
              <TBody>
                {campaign.materials.map((material) => (
                  <TR key={material.id}>
                    <TD className="min-w-48">
                      <span className="font-medium">{material.title}</span>
                      {safeExternalUrl(material.url) && (
                        <a href={safeExternalUrl(material.url)!} target="_blank" rel="noopener noreferrer" className="mt-0.5 flex items-center gap-1 text-xs text-primary-text hover:underline">فتح الملف<ExternalLink className="h-3 w-3" aria-hidden /></a>
                      )}
                      {material.notes && <p className="mt-0.5 text-xs text-muted-foreground">{material.notes}</p>}
                    </TD>
                    <TD className="text-xs">{material.materialKind ?? '—'}</TD>
                    <TD><Badge size="sm" tone={MATERIAL_STATUS[material.status].tone}>{MATERIAL_STATUS[material.status].label}</Badge></TD>
                    <TD className="text-xs">{phaseName(material.phaseId)}</TD>
                    <TD className="text-xs">{material.assignee?.name ?? '—'}</TD>
                    <TD className="whitespace-nowrap text-xs"><DueDate date={material.dueDate} done={material.status === 'READY' || material.status === 'PUBLISHED'} /></TD>
                    <TD className="num text-end">{formatNumber(material.posts)}</TD>
                    {canManage && (
                      <TD>
                        <RowActions actions={[
                          { key: 'edit', label: 'تعديل', variant: 'ghost', onSelect: () => setEditing({ kind: 'material', item: material }) },
                          { key: 'remove', label: 'حذف', variant: 'ghost', tone: 'danger', onSelect: () => setRemoving({ kind: 'material', id: material.id, name: material.title }) },
                        ]} />
                      </TD>
                    )}
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrapper>
        )}
      </Card>

      {editing && <PlanDialog campaign={campaign} target={editing} onClose={closeEditor} />}
      <RemovePlanItem campaignId={campaign.id} target={removing} onClose={() => setRemoving(null)} />
    </div>
  );
}

/** الموعد — والتأخّر يُقال كلمةً لا لوناً وحده */
export function DueDate({ date, done }: { date: string | null; done: boolean }) {
  if (!date) return <>—</>;
  return <>{formatDate(date)}{isOverdue(date, done) && <span className="ms-1 font-semibold text-danger">متأخرة</span>}</>;
}
