'use client';

import { useCallback, useState } from 'react';
import { ListTodo, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/button-group';
import { Card } from '@/components/ui/card';
import { Select, Textarea } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { RowActions } from '@/components/ui/row-actions';
import { EmptyState } from '@/components/ui/states';
import { Table, TableWrapper, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { api } from '@/lib/api-client';
import { isOverdue, TASK_STATUS, type CampaignTaskStatus } from '@/lib/domain/campaigns';
import { formatNumber } from '@/lib/utils';
import type { CampaignDetail } from '@/lib/campaigns/service';
import { PlanDialog, type PlanTarget } from '../plan-dialog';
import { useCampaignMutation } from '../shared';
import { DueDate, RemovePlanItem, type PlanRemoval } from './plan-tab';

type Task = CampaignDetail['tasks'][number];
type Filter = CampaignTaskStatus | 'ALL' | 'MINE' | 'LATE';

export function TasksTab({ campaign, canManage, userId }: { campaign: CampaignDetail; canManage: boolean; userId: string }) {
  const [filter, setFilter] = useState<Filter>('ALL');
  const [editing, setEditing] = useState<PlanTarget | null>(null);
  const [progress, setProgress] = useState<Task | null>(null);
  const [removing, setRemoving] = useState<PlanRemoval | null>(null);
  const closeEditor = useCallback(() => setEditing(null), []);
  const closeProgress = useCallback(() => setProgress(null), []);

  const matches = (task: Task, value: Filter) =>
    value === 'ALL' || (value === 'MINE' ? task.assignee?.id === userId : value === 'LATE' ? isOverdue(task.dueDate, task.status === 'DONE') : task.status === value);
  const tasks = campaign.tasks.filter((task) => matches(task, filter));
  const options: { value: Filter; label: string }[] = [
    { value: 'ALL', label: 'الكل' }, { value: 'MINE', label: 'مهامي' }, { value: 'LATE', label: 'المتأخرة' },
    ...(Object.keys(TASK_STATUS) as CampaignTaskStatus[]).map((value) => ({ value, label: TASK_STATUS[value].label })),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 no-print">
        <Segmented
          variant="pills" label="تصفية المهام" className="me-auto" value={filter} onChange={setFilter}
          options={options.map((option) => ({ value: option.value, label: `${option.label} (${formatNumber(campaign.tasks.filter((task) => matches(task, option.value)).length)})` }))}
        />
        {canManage && <Button startIcon={<Plus aria-hidden />} onClick={() => setEditing({ kind: 'task' })}>مهمة جديدة</Button>}
      </div>
      <Card>
        {tasks.length === 0 ? <EmptyState icon={ListTodo} title={campaign.tasks.length === 0 ? 'لا مهام بعد' : 'لا مهمة في هذا التصنيف'} /> : (
          <TableWrapper>
            <Table>
              <THead><TR><TH>المهمة</TH><TH>الحالة</TH><TH>المكلَّف</TH><TH>الفريق</TH><TH>الموعد</TH><TH>النتيجة</TH><TH>الإجراء</TH></TR></THead>
              <TBody>
                {tasks.map((task) => (
                  <TR key={task.id}>
                    <TD className="min-w-52"><span className="font-medium">{task.title}</span>{task.description && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{task.description}</p>}</TD>
                    <TD><Badge size="sm" tone={TASK_STATUS[task.status].tone}>{TASK_STATUS[task.status].label}</Badge></TD>
                    <TD className="text-xs">{task.assignee?.name ?? '—'}</TD>
                    <TD className="text-xs">{task.team ?? '—'}</TD>
                    <TD className="whitespace-nowrap text-xs"><DueDate date={task.dueDate} done={task.status === 'DONE'} /></TD>
                    <TD className="min-w-40 text-xs text-muted-foreground">{task.result ?? '—'}</TD>
                    <TD>
                      <RowActions actions={[
                        { key: 'progress', label: 'تحديث الحالة', hidden: task.assignee?.id !== userId || campaign.archived || canManage, onSelect: () => setProgress(task) },
                        { key: 'edit', label: 'تعديل', variant: 'ghost', hidden: !canManage, onSelect: () => setEditing({ kind: 'task', item: task }) },
                        { key: 'remove', label: 'حذف', variant: 'ghost', tone: 'danger', hidden: !canManage, onSelect: () => setRemoving({ kind: 'task', id: task.id, name: task.title }) },
                      ]} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrapper>
        )}
      </Card>
      {editing && <PlanDialog campaign={campaign} target={editing} onClose={closeEditor} />}
      {progress && <ProgressDialog campaignId={campaign.id} task={progress} onClose={closeProgress} />}
      <RemovePlanItem campaignId={campaign.id} target={removing} onClose={() => setRemoving(null)} />
    </div>
  );
}

/** ما يحدّثه المكلَّف في مهمّته: حالتها ونتيجتها لا غير */
function ProgressDialog({ campaignId, task, onClose }: { campaignId: string; task: Task; onClose: () => void }) {
  const [status, setStatus] = useState(task.status);
  const [result, setResult] = useState(task.result ?? '');
  const save = useCampaignMutation(() => api.put(`/api/campaigns/${campaignId}/plan`, { taskId: task.id, status, result }), { success: 'حُدّثت المهمة', onSuccess: onClose });
  return (
    <Modal
      open onClose={onClose} title="تحديث المهمة" description={task.title}
      footer={<><Button variant="secondary" onClick={onClose}>إلغاء</Button><Button loading={save.isPending} onClick={() => save.mutate(undefined)}>حفظ</Button></>}
    >
      <div className="space-y-4">
        <Select label="الحالة" value={status} onChange={(event) => setStatus(event.target.value as CampaignTaskStatus)}>
          {(Object.keys(TASK_STATUS) as CampaignTaskStatus[]).map((value) => <option key={value} value={value}>{TASK_STATUS[value].label}</option>)}
        </Select>
        <Textarea label="النتيجة" rows={4} maxLength={2000} value={result} onChange={(event) => setResult(event.target.value)} hint="تظهر في تقرير الحملة." />
      </div>
    </Modal>
  );
}
