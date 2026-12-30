'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/field';
import { Modal } from '@/components/ui/modal';
import { api } from '@/lib/api-client';
import { MATERIAL_STATUS, TASK_STATUS } from '@/lib/domain/campaigns';
import type { CampaignDetail } from '@/lib/campaigns/service';
import { useCampaignMutation, useCampaignOptions } from './shared';

type Phase = CampaignDetail['phases'][number];
type Material = CampaignDetail['materials'][number];
type Task = CampaignDetail['tasks'][number];
export type PlanTarget = { kind: 'phase'; item?: Phase } | { kind: 'material'; item?: Material } | { kind: 'task'; item?: Task };

const TITLES = { phase: ['مرحلة جديدة', 'تعديل المرحلة'], material: ['مادة جديدة', 'تعديل المادة'], task: ['مهمة جديدة', 'تعديل المهمة'] } as const;
const MATERIAL_KINDS = ['فيديو', 'تصميم', 'صورة', 'نص', 'بيان صحفي', 'بث مباشر'];

/** نموذجٌ واحد للمرحلة والمادة والمهمة — حقولها المشتركة أكثر من المختلفة */
export function PlanDialog({ campaign, target, onClose }: { campaign: CampaignDetail; target: PlanTarget; onClose: () => void }) {
  const options = useCampaignOptions();
  const { kind, item } = target;
  const [values, setValues] = useState(() => initial(target));
  const set = (patch: Record<string, string>) => setValues((current) => ({ ...current, ...patch }));
  const field = (name: string) => ({ value: values[name] ?? '', onChange: (event: { target: { value: string } }) => set({ [name]: event.target.value }) });

  const save = useCampaignMutation(
    () => {
      const body = { kind, ...values, phaseId: values.phaseId || null, assigneeId: values.assigneeId || null };
      return item ? api.patch(`/api/campaigns/${campaign.id}/plan`, { id: item.id, item: body }) : api.post(`/api/campaigns/${campaign.id}/plan`, body);
    },
    { success: 'حُفظت الخطة', failure: 'لم يُحفظ', onSuccess: onClose },
  );

  return (
    <Modal
      open onClose={onClose} title={TITLES[kind][item ? 1 : 0]}
      footer={<><Button variant="secondary" onClick={onClose}>إلغاء</Button><Button type="submit" form="plan-form" loading={save.isPending}>حفظ</Button></>}
    >
      <form id="plan-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); save.mutate(undefined); }}>
        <Input label={kind === 'phase' ? 'اسم المرحلة' : kind === 'material' ? 'اسم المادة' : 'عنوان المهمة'} required maxLength={kind === 'phase' ? 120 : 200} wrapperClassName="sm:col-span-2" {...field(kind === 'phase' ? 'name' : 'title')} />
        {kind !== 'material' && <Textarea label="الوصف" rows={3} maxLength={1000} wrapperClassName="sm:col-span-2" {...field('description')} />}
        {kind === 'material' && (
          <>
            <Input label="النوع" list="material-kinds" maxLength={60} {...field('materialKind')} />
            <datalist id="material-kinds">{MATERIAL_KINDS.map((name) => <option key={name} value={name} />)}</datalist>
          </>
        )}
        {kind !== 'phase' && (
          <Select label="الحالة" {...field('status')}>
            {Object.entries(kind === 'task' ? TASK_STATUS : MATERIAL_STATUS).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        )}
        {kind !== 'material' && <Input label="البداية" type="date" {...field('startDate')} />}
        <Input label={kind === 'phase' ? 'النهاية' : 'الموعد'} type="date" min={values.startDate || undefined} {...field(kind === 'phase' ? 'endDate' : 'dueDate')} />
        {kind !== 'phase' && (
          <>
            <Select label="المكلَّف" {...field('assigneeId')}>
              <option value="">بلا تكليف</option>{options.data?.users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
            </Select>
            <Select label="المرحلة" {...field('phaseId')}>
              <option value="">بلا مرحلة</option>{campaign.phases.map((phase) => <option key={phase.id} value={phase.id}>{phase.name}</option>)}
            </Select>
          </>
        )}
        {kind === 'task' && (
          <>
            <Input label="الفريق" list="campaign-teams" maxLength={80} {...field('team')} />
            <datalist id="campaign-teams">{campaign.teams.map((team) => <option key={team} value={team} />)}</datalist>
            <Textarea label="النتيجة" hint="تظهر في التقرير." rows={3} maxLength={2000} wrapperClassName="sm:col-span-2" {...field('result')} />
          </>
        )}
        {kind === 'material' && (
          <>
            <Input label="رابط الملف" type="url" dir="ltr" placeholder="https://" wrapperClassName="sm:col-span-2" {...field('url')} />
            <Textarea label="ملاحظات" rows={2} maxLength={1000} wrapperClassName="sm:col-span-2" {...field('notes')} />
          </>
        )}
      </form>
    </Modal>
  );
}

function initial({ kind, item }: PlanTarget): Record<string, string> {
  if (kind === 'phase') return { name: item?.name ?? '', description: item?.description ?? '', startDate: item?.startDate ?? '', endDate: item?.endDate ?? '' };
  if (kind === 'material') {
    return {
      title: item?.title ?? '', materialKind: item?.materialKind ?? '', status: item?.status ?? 'REQUIRED', dueDate: item?.dueDate ?? '',
      phaseId: item?.phaseId ?? '', assigneeId: item?.assignee?.id ?? '', url: item?.url ?? '', notes: item?.notes ?? '',
    };
  }
  return {
    title: item?.title ?? '', description: item?.description ?? '', status: item?.status ?? 'TODO', startDate: item?.startDate ?? '', dueDate: item?.dueDate ?? '',
    phaseId: item?.phaseId ?? '', assigneeId: item?.assignee?.id ?? '', team: item?.team ?? '', result: item?.result ?? '',
  };
}
