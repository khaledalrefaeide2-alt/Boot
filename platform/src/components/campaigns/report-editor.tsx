'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, CopyPlus, FileSpreadsheet, FileText, FileType2, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/field';
import { LinkButton } from '@/components/ui/link-button';
import { ConfirmDialog } from '@/components/ui/modal';
import { ErrorState, SkeletonCards } from '@/components/ui/states';
import { api } from '@/lib/api-client';
import { useCan } from '@/lib/auth/permissions-client';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { REPORT_TYPE, type CampaignReportType } from '@/lib/domain/campaigns';
import { NARRATIVE_LABELS, narrativeOrigin, type NarrativeKey, type ReportNarrative } from '@/lib/campaigns/report/types';
import { formatDateTime, formatNumber } from '@/lib/utils';
import { errorText, Period, useCampaignMutation } from './shared';

interface ReportResponse {
  report: {
    id: string; title: string; type: CampaignReportType; status: 'DRAFT' | 'APPROVED'; revision: number; periodFrom: string; periodTo: string;
    snapshotAt: string; updatedAt: string; createdBy: string | null; approvedBy: string | null; approvedAt: string | null; narrative: ReportNarrative;
  };
  campaign: { id: string; name: string; archived: boolean };
  versions: { id: string; revision: number; status: 'DRAFT' | 'APPROVED'; createdAt: string }[];
  aiAvailable: boolean;
}

const KEYS = Object.keys(NARRATIVE_LABELS) as NarrativeKey[];
type Draft = Record<NarrativeKey, string> & { title: string };

export function ReportEditor({ campaignId, reportId }: { campaignId: string; reportId: string }) {
  const router = useRouter();
  const base = `/api/campaigns/${campaignId}/reports/${reportId}`;
  const canManage = useCan(PERMISSIONS.CAMPAIGNS_MANAGE);
  const canApprove = useCan(PERMISSIONS.CAMPAIGNS_REPORTS_APPROVE);
  const canExport = useCan(PERMISSIONS.REPORTS_EXPORT);
  const query = useQuery({ queryKey: ['campaigns', 'report', campaignId, reportId], queryFn: () => api.get<ReportResponse>(base) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirming, setConfirming] = useState<'approve' | 'delete' | null>(null);

  const save = useCampaignMutation(
    ({ title, ...narrative }: Draft) => api.patch(base, { title, narrative }),
    { success: 'حُفظت النصوص وراجعتها', failure: 'لم تُحفظ النصوص', onSuccess: () => { void query.refetch().then(() => setDraft(null)); } },
  );
  const act = useCampaignMutation((action: 'refresh' | 'ai' | 'approve' | 'revise') => api.post<{ id: string }>(base, { action }), {
    success: (_data, action) => ({ refresh: 'حُدّثت أرقام المسودة', ai: 'كُتبت الصياغة. راجعها قبل الاعتماد', approve: 'اعتُمد التقرير وثبتت أرقامه', revise: 'أُنشئت نسخة جديدة' })[action],
    onSuccess: ({ id }, action) => { setConfirming(null); if (action === 'revise') router.push(`/campaigns/${campaignId}/reports/${id}`); },
  });
  const remove = useCampaignMutation(() => api.delete(base), { success: 'حُذفت المسودة', onSuccess: () => router.push(`/campaigns/${campaignId}?tab=reports`) });

  if (query.isPending) return <SkeletonCards count={4} />;
  if (query.isError) return <Card><ErrorState description={errorText(query.error)} action={<LinkButton href={`/campaigns/${campaignId}?tab=reports`} variant="secondary">تقارير الحملة</LinkButton>} /></Card>;

  const { report, campaign, versions, aiAvailable } = query.data;
  const editable = canManage && report.status === 'DRAFT' && !campaign.archived;
  const unreviewed = KEYS.some((key) => report.narrative[key].source === 'ai');
  const values: Draft = draft ?? { title: report.title, summary: report.narrative.summary.text, notes: report.narrative.notes.text, recommendations: report.narrative.recommendations.text };
  const edit = (patch: Partial<Draft>) => setDraft({ ...values, ...patch });
  const latest = versions.reduce((max, version) => Math.max(max, version.revision), 0);

  return (
    <>
      <PageHeader
        eyebrow={campaign.name} title={report.title}
        description={`${REPORT_TYPE[report.type]} · النسخة ${formatNumber(report.revision)}`}
        action={<LinkButton href={`/campaigns/${campaignId}?tab=reports`} variant="secondary">كلّ التقارير</LinkButton>}
      />
      <div className="mb-5 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <Badge tone={report.status === 'APPROVED' ? 'success' : 'warning'}>{report.status === 'APPROVED' ? 'معتمد' : 'مسودة'}</Badge>
        <Period from={report.periodFrom} to={report.periodTo} /><span>· الأرقام كما كانت في {formatDateTime(report.snapshotAt)}</span>
        {report.approvedAt && <span>· اعتمده {report.approvedBy ?? '—'} في {formatDateTime(report.approvedAt)}</span>}
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <CardHeader title="المعاينة" description={draft ? 'احفظ النصوص لتظهر في المعاينة.' : 'صفحات التقرير كما ستُصدَّر إلى PDF.'} />
          <div className="max-h-[80vh] overflow-y-auto bg-surface-3 p-3 sm:p-5">
            {/* صورةٌ لا إطار: سياسة الأمان تمنع تضمين الصفحات، والرابط يتغيّر بتغيّر التقرير */}
            <img src={`${base}/preview?v=${encodeURIComponent(report.updatedAt)}`} alt={`معاينة ${report.title}`} className="mx-auto min-h-96 w-full max-w-3xl bg-white shadow-elev-2" />
          </div>
        </Card>

        <div className="space-y-5">
          {canExport && (
            <Card>
              <CardHeader title="التصدير" description={report.status === 'DRAFT' ? 'يُطبع على المسودة أنها غير معتمدة.' : undefined} />
              <CardBody className="flex flex-wrap gap-2">
                <LinkButton href={`${base}/export?format=pdf`} as="a"><FileText aria-hidden />PDF</LinkButton>
                <LinkButton href={`${base}/export?format=docx`} as="a" variant="secondary"><FileType2 aria-hidden />Word</LinkButton>
                <LinkButton href={`${base}/export?format=xlsx`} as="a" variant="secondary"><FileSpreadsheet aria-hidden />Excel</LinkButton>
              </CardBody>
            </Card>
          )}

          <Card>
            <CardHeader
              title="نصوص التقرير"
              action={editable && aiAvailable && <Button size="sm" variant="secondary" startIcon={<Sparkles aria-hidden />} loading={act.isPending && act.variables === 'ai'} disabled={draft !== null} onClick={() => act.mutate('ai')}>صياغة بالذكاء الاصطناعي</Button>}
            />
            <CardBody className="space-y-4">
              {unreviewed && <Alert tone="warning" title="نصّ مولّد بالذكاء الاصطناعي ينتظر المراجعة">اقرأه وعدّله ثم احفظه. لا يُعتمد التقرير قبل ذلك.</Alert>}
              {editable && <Input label="العنوان" maxLength={200} value={values.title} onChange={(event) => edit({ title: event.target.value })} />}
              {KEYS.map((key) => (
                <div key={key} className="space-y-1.5">
                  {editable ? <Textarea label={NARRATIVE_LABELS[key]} rows={key === 'summary' ? 7 : 5} maxLength={6000} value={values[key]} onChange={(event) => edit({ [key]: event.target.value })} />
                    : <><h3 className="text-sm font-bold text-heading">{NARRATIVE_LABELS[key]}</h3><p className="whitespace-pre-line text-sm leading-7">{report.narrative[key].text || '—'}</p></>}
                  {report.narrative[key].text && <p className="flex items-center gap-1 text-xs text-muted-foreground">{report.narrative[key].ai && <Sparkles className="h-3 w-3" aria-hidden />}{narrativeOrigin(report.narrative[key])}</p>}
                </div>
              ))}
              {editable && (draft || unreviewed) && (
                <div className="flex flex-wrap gap-2">
                  <Button loading={save.isPending} onClick={() => save.mutate(values)}>{unreviewed ? 'راجعتها، حفظ' : 'حفظ النصوص'}</Button>
                  {draft && <Button variant="secondary" onClick={() => setDraft(null)}>تراجع</Button>}
                </div>
              )}
            </CardBody>
          </Card>

          {canManage && !campaign.archived && (
            <Card>
              <CardHeader title={report.status === 'DRAFT' ? 'الاعتماد' : 'تعديل تقرير معتمد'} description={report.status === 'DRAFT' ? 'بعد الاعتماد تثبت الأرقام والنصوص.' : 'المعتمد لا يتغيّر. النسخة الجديدة مسودة بأرقام اليوم، وتبقى هذه محفوظة.'} />
              <CardBody className="flex flex-wrap gap-2">
                {report.status === 'DRAFT' ? (
                  <>
                    {canApprove && <Button startIcon={<BadgeCheck aria-hidden />} disabled={draft !== null || unreviewed} onClick={() => setConfirming('approve')}>اعتماد التقرير</Button>}
                    <Button variant="secondary" startIcon={<RefreshCw aria-hidden />} loading={act.isPending && act.variables === 'refresh'} disabled={draft !== null} onClick={() => act.mutate('refresh')}>تحديث الأرقام</Button>
                    <Button variant="ghost" className="text-danger" startIcon={<Trash2 aria-hidden />} onClick={() => setConfirming('delete')}>حذف المسودة</Button>
                  </>
                ) : report.revision === latest ? (
                  <Button variant="secondary" startIcon={<CopyPlus aria-hidden />} loading={act.isPending && act.variables === 'revise'} onClick={() => act.mutate('revise')}>نسخة جديدة</Button>
                ) : <p className="text-sm text-muted-foreground">يوجد أحدث من هذه النسخة.</p>}
              </CardBody>
            </Card>
          )}

          {versions.length > 1 && (
            <Card>
              <CardHeader title="النسخ" />
              <ul className="divide-y divide-border">
                {[...versions].sort((a, b) => b.revision - a.revision).map((version) => (
                  <li key={version.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                    <span className="flex-1">النسخة {formatNumber(version.revision)}<span className="block text-xs text-muted-foreground">{formatDateTime(version.createdAt)}</span></span>
                    <Badge size="sm" tone={version.status === 'APPROVED' ? 'success' : 'warning'}>{version.status === 'APPROVED' ? 'معتمدة' : 'مسودة'}</Badge>
                    {version.id === report.id ? <span className="text-xs text-muted-foreground">المعروضة</span> : <LinkButton href={`/campaigns/${campaignId}/reports/${version.id}`} size="sm" variant="secondary">فتح</LinkButton>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirming !== null} onClose={() => setConfirming(null)} loading={act.isPending || remove.isPending} tone={confirming === 'delete' ? 'danger' : 'primary'}
        onConfirm={() => (confirming === 'delete' ? remove.mutate(undefined) : act.mutate('approve'))}
        title={confirming === 'delete' ? 'حذف المسودة' : 'اعتماد التقرير'} confirmLabel={confirming === 'delete' ? 'حذف' : 'اعتماد'}
        message={confirming === 'delete' ? 'تُحذف هذه المسودة ونصوصها. لا يمكن التراجع.' : 'تُحفظ الأرقام والنصوص كما تراها الآن، ولا يمكن تعديلها بعد ذلك إلا بنسخة جديدة.'}
      />
    </>
  );
}
