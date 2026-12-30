'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, FileText, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Checkbox, Input, Select } from '@/components/ui/field';
import { LinkButton } from '@/components/ui/link-button';
import { Modal } from '@/components/ui/modal';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TableWrapper, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { api } from '@/lib/api-client';
import { REPORT_TYPE, WEEKDAYS, type CampaignReportType } from '@/lib/domain/campaigns';
import { todayKey } from '@/lib/domain/time-zone';
import { formatDateTime, formatNumber } from '@/lib/utils';
import type { ReportListItem } from '@/lib/campaigns/report/service';
import type { CampaignDetail } from '@/lib/campaigns/service';
import { errorText, Period, useCampaignMutation } from '../shared';

export function ReportsTab({ campaign, canManage }: { campaign: CampaignDetail; canManage: boolean }) {
  const [creating, setCreating] = useState(false);
  const close = useCallback(() => setCreating(false), []);
  const query = useQuery({ queryKey: ['campaigns', 'reports', campaign.id], queryFn: () => api.get<{ reports: ReportListItem[] }>(`/api/campaigns/${campaign.id}/reports`) });

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader
          title="تقارير الحملة" description="التقرير المعتمد يحفظ أرقامه كما كانت لحظة اعتماده، ولا يتغيّر بعدها."
          action={canManage && <Button startIcon={<Plus aria-hidden />} onClick={() => setCreating(true)}>تقرير جديد</Button>}
        />
        {query.isPending ? <SkeletonRows rows={4} /> : query.isError ? <ErrorState description={errorText(query.error)} /> : query.data.reports.length === 0 ? (
          <EmptyState icon={FileText} title="لا تقارير بعد" description="أنشئ تقريراً يومياً أو أسبوعياً أو شهرياً أو ختامياً، وعاينه قبل اعتماده." />
        ) : (
          <TableWrapper>
            <Table>
              <THead><TR><TH>التقرير</TH><TH>النوع</TH><TH>الفترة</TH><TH>الحالة</TH><TH>أُنشئ</TH><TH>اعتمده</TH><TH>الإجراء</TH></TR></THead>
              <TBody>
                {query.data.reports.map((report) => (
                  <TR key={report.id}>
                    <TD className="min-w-48"><span className="font-medium">{report.title}</span>{report.revision > 1 && <span className="ms-2 text-xs text-muted-foreground">نسخة <span className="num">{formatNumber(report.revision)}</span></span>}</TD>
                    <TD className="text-xs">{REPORT_TYPE[report.type]}</TD>
                    <TD className="whitespace-nowrap text-xs"><Period from={report.periodFrom} to={report.periodTo} /></TD>
                    <TD><Badge size="sm" tone={report.status === 'APPROVED' ? 'success' : 'warning'}>{report.status === 'APPROVED' ? 'معتمد' : 'مسودة'}</Badge></TD>
                    <TD className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(report.createdAt)}<span className="block">{report.createdBy ?? '—'}</span></TD>
                    <TD className="text-xs">{report.approvedBy ?? '—'}</TD>
                    <TD><LinkButton href={`/campaigns/${campaign.id}/reports/${report.id}`} size="sm" variant="secondary">{report.status === 'APPROVED' ? 'عرض وتصدير' : 'معاينة ومراجعة'}</LinkButton></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrapper>
        )}
      </Card>
      <Schedules campaign={campaign} canManage={canManage} />
      {creating && <CreateReport campaign={campaign} onClose={close} />}
    </div>
  );
}

function CreateReport({ campaign, onClose }: { campaign: CampaignDetail; onClose: () => void }) {
  const router = useRouter();
  const today = todayKey();
  const anchor = today < campaign.startDate ? campaign.startDate : today > campaign.endDate ? campaign.endDate : today;
  const [values, setValues] = useState({ type: 'WEEKLY' as CampaignReportType, anchor, from: campaign.startDate, to: anchor, title: '' });
  const [platformIds, setPlatformIds] = useState<string[]>([]);
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const set = (patch: Partial<typeof values>) => setValues((current) => ({ ...current, ...patch }));
  const platforms = [...new Map(campaign.accounts.map((account) => [account.platform.id, account.platform.name]))];
  const accounts = campaign.accounts.filter((account) => platformIds.length === 0 || platformIds.includes(account.platform.id));
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  const custom = values.type === 'CUSTOM';

  const create = useCampaignMutation(
    () => api.post<{ id: string }>(`/api/campaigns/${campaign.id}/reports`, {
      type: values.type, title: values.title, platformIds, accountIds: accountIds.filter((id) => accounts.some((account) => account.id === id)),
      ...(custom ? { from: values.from, to: values.to } : { anchor: values.anchor }),
    }),
    { failure: 'لم يُنشأ التقرير', onSuccess: ({ id }) => router.push(`/campaigns/${campaign.id}/reports/${id}`) },
  );

  return (
    <Modal
      open onClose={onClose} title="تقرير جديد" description="يُبنى مسودةً من المنشورات المعتمدة، ثم تعاينه وتعتمده."
      footer={<><Button variant="secondary" onClick={onClose}>إلغاء</Button><Button type="submit" form="report-form" loading={create.isPending}>إنشاء المسودة</Button></>}
    >
      <form id="report-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); create.mutate(undefined); }}>
        <Select label="النوع" value={values.type} onChange={(event) => set({ type: event.target.value as CampaignReportType })}>
          {(Object.keys(REPORT_TYPE) as CampaignReportType[]).map((type) => <option key={type} value={type}>{REPORT_TYPE[type]}</option>)}
        </Select>
        {custom ? (
          <>
            <span className="hidden sm:block" />
            <Input label="من" type="date" required min={campaign.startDate} max={values.to} value={values.from} onChange={(event) => set({ from: event.target.value })} />
            <Input label="إلى" type="date" required min={values.from} max={campaign.endDate} value={values.to} onChange={(event) => set({ to: event.target.value })} />
          </>
        ) : values.type !== 'FINAL' && (
          <Input
            label={values.type === 'DAILY' ? 'اليوم' : values.type === 'WEEKLY' ? 'يوم من الأسبوع' : 'يوم من الشهر'} type="date" required
            min={campaign.startDate} max={campaign.endDate} value={values.anchor} onChange={(event) => set({ anchor: event.target.value })}
          />
        )}
        <Input label="العنوان" maxLength={200} wrapperClassName="sm:col-span-2" value={values.title} onChange={(event) => set({ title: event.target.value })} placeholder="يُكتب تلقائياً من النوع والفترة إن تُرك فارغاً" />
        {platforms.length > 1 && (
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-sm font-medium">المنصات <span className="font-normal text-muted-foreground">(بلا اختيار تشمل الكل)</span></legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">{platforms.map(([id, name]) => <Checkbox key={id} label={name} checked={platformIds.includes(id)} onChange={() => setPlatformIds(toggle(platformIds, id))} />)}</div>
          </fieldset>
        )}
        {accounts.length > 1 && (
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-sm font-medium">الحسابات <span className="font-normal text-muted-foreground">(بلا اختيار تشمل الكل)</span></legend>
            <div className="grid max-h-44 gap-2 overflow-y-auto rounded-card border border-border p-3 sm:grid-cols-2">
              {accounts.map((account) => <Checkbox key={account.id} label={`${account.name} — ${account.platform.name}`} checked={accountIds.includes(account.id)} onChange={() => setAccountIds(toggle(accountIds, account.id))} />)}
            </div>
          </fieldset>
        )}
      </form>
    </Modal>
  );
}

type ScheduleType = 'DAILY' | 'WEEKLY' | 'MONTHLY';
interface Schedule { type: ScheduleType; isEnabled: boolean; hour: number; weekday: number; monthDay: number; nextRunAt: string | null; lastRunAt: string | null }
const DEFAULTS: Schedule[] = (['DAILY', 'WEEKLY', 'MONTHLY'] as const).map((type) => ({ type, isEnabled: false, hour: 8, weekday: 0, monthDay: 1, nextRunAt: null, lastRunAt: null }));

function Schedules({ campaign, canManage }: { campaign: CampaignDetail; canManage: boolean }) {
  const query = useQuery({ queryKey: ['campaigns', 'schedules', campaign.id], queryFn: () => api.get<{ schedules: Schedule[] }>(`/api/campaigns/${campaign.id}/schedules`) });
  const [draft, setDraft] = useState<Schedule[] | null>(null);
  const saved = DEFAULTS.map((item) => query.data?.schedules.find((row) => row.type === item.type) ?? item);
  const rows = draft ?? saved;
  const update = (type: ScheduleType, patch: Partial<Schedule>) => setDraft(rows.map((row) => (row.type === type ? { ...row, ...patch } : row)));
  const save = useCampaignMutation(
    () => api.put(`/api/campaigns/${campaign.id}/schedules`, { schedules: rows.map(({ type, isEnabled, hour, weekday, monthDay }) => ({ type, isEnabled, hour, weekday, monthDay })) }),
    { success: 'حُفظت الجدولة', onSuccess: () => { void query.refetch().then(() => setDraft(null)); } },
  );

  return (
    <Card>
      <CardHeader
        title="الجدولة التلقائية"
        description="تُنشأ مسودة عن آخر فترة مكتملة ويصل إشعار داخل المنصة، ثم تراجعها وتعتمدها. لا يُرسل شيء خارج المنصة."
        action={canManage && draft && <Button size="sm" loading={save.isPending} onClick={() => save.mutate(undefined)}>حفظ الجدولة</Button>}
      />
      <CardBody>
        {query.isPending ? <SkeletonRows rows={3} /> : (
          <ul className="divide-y divide-border">
            {rows.map((row) => (
              <li key={row.type} className="grid items-center gap-3 py-3 sm:grid-cols-[1.2fr_1fr_1fr_1.4fr]">
                <Checkbox label={REPORT_TYPE[row.type]} checked={row.isEnabled} disabled={!canManage} onChange={(event) => update(row.type, { isEnabled: event.target.checked })} />
                {row.type === 'WEEKLY' ? (
                  <Select aria-label="يوم الأسبوع" disabled={!canManage || !row.isEnabled} value={row.weekday} onChange={(event) => update(row.type, { weekday: Number(event.target.value) })}>
                    {WEEKDAYS.map((day, index) => <option key={day} value={index}>{day}</option>)}
                  </Select>
                ) : row.type === 'MONTHLY' ? (
                  <Select aria-label="يوم الشهر" disabled={!canManage || !row.isEnabled} value={row.monthDay} onChange={(event) => update(row.type, { monthDay: Number(event.target.value) })}>
                    {Array.from({ length: 28 }, (_, index) => <option key={index} value={index + 1}>اليوم {index + 1}</option>)}
                  </Select>
                ) : <span className="hidden text-sm text-muted-foreground sm:block">كلّ يوم</span>}
                <Select aria-label="الساعة" disabled={!canManage || !row.isEnabled} value={row.hour} onChange={(event) => update(row.type, { hour: Number(event.target.value) })}>
                  {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{`${String(hour).padStart(2, '0')}:00`}</option>)}
                </Select>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  {draft ? 'احفظ ليُحسب الموعد' : row.isEnabled && row.nextRunAt ? `التالي ${formatDateTime(row.nextRunAt)} بتوقيت دمشق` : 'غير مفعّل'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
