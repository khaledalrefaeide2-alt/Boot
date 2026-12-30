'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ImagePlus, Plus, Search, Trash2 } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FormFooter, Segmented } from '@/components/ui/button-group';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Checkbox, Input, Select, Textarea } from '@/components/ui/field';
import { LinkButton } from '@/components/ui/link-button';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api-client';
import {
  ACCOUNT_ROLE, CAMPAIGN_METRICS, CAMPAIGN_METRIC_KEYS, CAMPAIGN_STATUS,
  type CampaignAccountRole, type CampaignMetric, type CampaignStatus,
} from '@/lib/domain/campaigns';
import { formatNumber } from '@/lib/utils';
import type { CampaignDetail } from '@/lib/campaigns/service';
import { CampaignCover, errorText, useCampaignMutation, useCampaignOptions } from './shared';
import { TermsInput } from './terms-input';

interface RuleDraft {
  key: string; id?: string; name: string; allTerms: string[]; anyTerms: string[]; hashtags: string[]; hashtagsAll: boolean; excludeTerms: string[]; autoApprove: boolean;
  /** قاعدةٌ بلا كلمات: كلّ منشورات الحسابات المختارة — لا تُحفظ إلا بطلبٍ صريح */
  accountsOnly: boolean;
}
interface KpiDraft { key: string; id?: string; metric: CampaignMetric; label: string; unit: string; target: string }

let counter = 0;
const nextKey = () => `draft-${(counter += 1)}`;
const newRule = (index: number): RuleDraft => ({
  key: nextKey(), name: `قاعدة ${index}`, allTerms: [], anyTerms: [], hashtags: [], hashtagsAll: false, excludeTerms: [], autoApprove: false, accountsOnly: false,
});
const isEmptyRule = (rule: Pick<RuleDraft, 'allTerms' | 'anyTerms' | 'hashtags'>) => rule.allTerms.length + rule.anyTerms.length + rule.hashtags.length === 0;
const newKpi = (metric: CampaignMetric): KpiDraft => ({
  key: nextKey(), metric, label: metric === 'CUSTOM' ? '' : CAMPAIGN_METRICS[metric].label, unit: CAMPAIGN_METRICS[metric].unit, target: '',
});

function initial(campaign?: CampaignDetail) {
  return {
    name: campaign?.name ?? '', description: campaign?.description ?? '', objectives: campaign?.objectives ?? '', department: campaign?.department ?? '',
    teams: campaign?.teams ?? [], status: (campaign?.status ?? 'PLANNING') as CampaignStatus,
    startDate: campaign?.startDate ?? '', endDate: campaign?.endDate ?? '', managerId: campaign?.manager?.id ?? '',
    accounts: new Map<string, CampaignAccountRole>(campaign?.accounts.map((account) => [account.id, account.role])),
    rules: campaign?.rules.map((rule): RuleDraft => ({ ...rule, key: rule.id, accountsOnly: isEmptyRule(rule) })) ?? [newRule(1)],
    kpis: campaign?.kpis.map((kpi): KpiDraft => ({ key: kpi.id, id: kpi.id, metric: kpi.metric, label: kpi.label, unit: kpi.unit ?? '', target: String(kpi.target) })) ?? [newKpi('POSTS'), newKpi('ENGAGEMENT')],
  };
}

export function CampaignForm({ campaign }: { campaign?: CampaignDetail }) {
  const router = useRouter();
  const toast = useToast();
  const options = useCampaignOptions();
  const [form, setForm] = useState(() => initial(campaign));
  const [cover, setCover] = useState<File | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<typeof form>) => setForm((current) => ({ ...current, ...patch }));
  const preview = useMemo(() => (cover ? URL.createObjectURL(cover) : null), [cover]);

  const save = useCampaignMutation(
    async () => {
      const body = {
        ...form,
        managerId: form.managerId || null,
        accounts: [...form.accounts].map(([accountId, role]) => ({ accountId, role })),
        rules: form.rules.filter((rule) => !isEmptyRule(rule) || (rule.accountsOnly && form.accounts.size > 0)).map(({ key: _key, accountsOnly: _only, ...rule }) => rule),
        kpis: form.kpis.filter((kpi) => kpi.target.trim() !== '').map(({ key: _key, ...kpi }) => ({ ...kpi, target: Number(kpi.target) })),
      };
      const saved = campaign
        ? await api.patch<{ id: string; scan: { approved: number; pending: number } }>(`/api/campaigns/${campaign.id}`, body)
        : await api.post<{ id: string; scan: { approved: number; pending: number } }>('/api/campaigns', body);
      // الغلاف بعد الحفظ: فشلُه لا يُضيع حملةً كُتبت
      try {
        if (cover) {
          const upload = new FormData();
          upload.append('file', cover);
          await api.upload(`/api/campaigns/${saved.id}/cover`, upload);
        } else if (removeCover && campaign?.coverKey) await api.delete(`/api/campaigns/${saved.id}/cover`);
      } catch (error) {
        toast.error('حُفظت الحملة ولم يُحفظ الغلاف', errorText(error));
      }
      return saved;
    },
    {
      failure: 'لم تُحفظ الحملة',
      success: ({ scan }) => `حُفظت الحملة. رُبط ${formatNumber(scan.approved)} منشوراً، وللمراجعة ${formatNumber(scan.pending)}`,
      onSuccess: ({ id }) => router.push(`/campaigns/${id}`),
    },
  );

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const missing = form.kpis.find((kpi) => kpi.target.trim() !== '' && !kpi.label.trim());
    if (missing) return setProblem('اكتب اسم المؤشر المخصّص');
    if (form.endDate < form.startDate) return setProblem('تاريخ النهاية قبل البداية');
    setProblem(null);
    save.mutate(undefined);
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      {problem && <Alert tone="danger" title={problem} />}

      <Card>
        <CardHeader title="بيانات الحملة" />
        <CardBody className="grid gap-4 lg:grid-cols-[1fr_20rem]">
          <div className="space-y-4">
            <Input label="اسم الحملة" required maxLength={160} value={form.name} onChange={(event) => set({ name: event.target.value })} />
            <Textarea label="الوصف" rows={3} maxLength={2000} value={form.description} onChange={(event) => set({ description: event.target.value })} />
            <Textarea label="الأهداف" hint="كلّ هدف في سطر، وتظهر قائمةً في التقرير." rows={4} maxLength={4000} value={form.objectives} onChange={(event) => set({ objectives: event.target.value })} />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium text-foreground">صورة الغلاف</p>
            <div className="relative aspect-video overflow-hidden rounded-card border border-border bg-brand-900">
              {preview ? (
                // معاينة ملفّ على الجهاز، ولم يُرفع بعد
                <img src={preview} alt="معاينة الغلاف" className="h-full w-full object-cover" />
              ) : <CampaignCover id={campaign?.id ?? ''} coverKey={removeCover ? null : campaign?.coverKey ?? null} eager />}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex h-control-compact cursor-pointer items-center gap-2 rounded-control border border-border-input bg-surface px-3 text-sm font-semibold text-foreground hover:bg-surface-2 focus-within:shadow-[0_0_0_2px_var(--surface),0_0_0_4px_var(--ring)]">
                <ImagePlus className="h-[18px] w-[18px]" aria-hidden />
                اختيار صورة
                <input
                  type="file" accept="image/jpeg,image/png,image/webp" className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0] ?? null;
                    if (file && file.size > 5 * 1024 * 1024) return setProblem('حجم صورة الغلاف يتجاوز 5 ميغابايت');
                    setProblem(null); setCover(file); setRemoveCover(false);
                  }}
                />
              </label>
              {(cover || (campaign?.coverKey && !removeCover)) && (
                <Button type="button" variant="ghost" size="sm" onClick={() => { setCover(null); setRemoveCover(true); }}>إزالة</Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">JPG أو PNG أو WebP حتى 5 ميغابايت.</p>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="الفترة والمسؤولية" />
        <CardBody className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <Input label="تاريخ البداية" type="date" required value={form.startDate} onChange={(event) => set({ startDate: event.target.value })} />
          <Input label="تاريخ النهاية" type="date" required min={form.startDate || undefined} value={form.endDate} onChange={(event) => set({ endDate: event.target.value })} />
          <Select label="الحالة" value={form.status} onChange={(event) => set({ status: event.target.value as CampaignStatus })} hint="الربط التلقائي الدوري يعمل للحملات النشطة.">
            {(Object.keys(CAMPAIGN_STATUS) as CampaignStatus[]).map((status) => <option key={status} value={status}>{CAMPAIGN_STATUS[status].label}</option>)}
          </Select>
          <Input label="الجهة" maxLength={160} value={form.department} onChange={(event) => set({ department: event.target.value })} placeholder="مثال: وزارة النقل" />
          <Select label="مسؤول الحملة" value={form.managerId} onChange={(event) => set({ managerId: event.target.value })}>
            <option value="">بلا تحديد</option>
            {options.data?.users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
          </Select>
          <TermsInput label="الفرق المشاركة" value={form.teams} onChange={(teams) => set({ teams })} placeholder="اكتب اسم الفريق ثم Enter" />
        </CardBody>
      </Card>

      <AccountsPicker accounts={options.data?.accounts ?? []} groups={options.data?.groups ?? []} value={form.accounts} onChange={(accounts) => set({ accounts })} />

      <Card>
        <CardHeader
          title="الكلمات والوسوم"
          description="يكفي أن يطابق المنشور قاعدة واحدة. ويشمل البحث اختلافات الكتابة العربية مثل (أ، إ، ا) و(ة، ه) بلا تغيير النص الأصلي."
          action={<Button type="button" variant="secondary" size="sm" startIcon={<Plus aria-hidden />} disabled={form.rules.length >= 20} onClick={() => set({ rules: [...form.rules, newRule(form.rules.length + 1)] })}>إضافة قاعدة</Button>}
        />
        <CardBody className="space-y-4">
          {form.rules.length === 0 && <p className="text-sm text-muted-foreground">بلا قواعد لا يعمل الربط التلقائي، وتبقى الإضافة اليدوية وبالروابط وExcel.</p>}
          {form.rules.map((rule, index) => (
            <RuleEditor
              key={rule.key} rule={rule} hasAccounts={form.accounts.size > 0}
              onChange={(patch) => set({ rules: form.rules.map((item, at) => (at === index ? { ...item, ...patch } : item)) })}
              onRemove={() => set({ rules: form.rules.filter((_, at) => at !== index) })}
            />
          ))}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="المؤشرات المستهدفة"
          description="المؤشر الذي بلا مستهدف لا يُحفظ."
          action={<Button type="button" variant="secondary" size="sm" startIcon={<Plus aria-hidden />} disabled={form.kpis.length >= 20} onClick={() => set({ kpis: [...form.kpis, newKpi('CUSTOM')] })}>إضافة مؤشر</Button>}
        />
        <CardBody className="space-y-4">
          {form.kpis.map((kpi, index) => {
            const update = (patch: Partial<KpiDraft>) => set({ kpis: form.kpis.map((item, at) => (at === index ? { ...item, ...patch } : item)) });
            const taken = new Set(form.kpis.filter((item) => item.key !== kpi.key && item.metric !== 'CUSTOM').map((item) => item.metric));
            return (
              <div key={kpi.key} className="grid items-start gap-3 rounded-card border border-border p-4 sm:grid-cols-2 xl:grid-cols-[1.2fr_1.4fr_1fr_1fr_auto]">
                <Select
                  label="النوع" value={kpi.metric} hint={CAMPAIGN_METRICS[kpi.metric].manual ? 'تُدخل قيمته يدوياً بمصدرها' : 'يُحسب من المنشورات'}
                  onChange={(event) => { const { metric, label, unit } = newKpi(event.target.value as CampaignMetric); update({ metric, label, unit }); }}
                >
                  {CAMPAIGN_METRIC_KEYS.map((metric) => <option key={metric} value={metric} disabled={taken.has(metric)}>{CAMPAIGN_METRICS[metric].label}</option>)}
                </Select>
                <Input label="اسم المؤشر" maxLength={80} value={kpi.label} onChange={(event) => update({ label: event.target.value })} />
                <Input label="المستهدف" type="number" min={0} step="any" inputMode="decimal" dir="ltr" value={kpi.target} onChange={(event) => update({ target: event.target.value })} />
                <Input label="الوحدة" maxLength={30} value={kpi.unit} onChange={(event) => update({ unit: event.target.value })} />
                <Button type="button" variant="ghost" size="icon" className="text-danger xl:mt-[1.625rem]" aria-label={`حذف مؤشر ${kpi.label || 'جديد'}`} onClick={() => set({ kpis: form.kpis.filter((_, at) => at !== index) })}>
                  <Trash2 aria-hidden />
                </Button>
              </div>
            );
          })}
          <FormFooter>
            <Button type="submit" loading={save.isPending}>{campaign ? 'حفظ التعديلات' : 'إنشاء الحملة'}</Button>
            <LinkButton href={campaign ? `/campaigns/${campaign.id}` : '/campaigns'} variant="secondary">إلغاء</LinkButton>
          </FormFooter>
        </CardBody>
      </Card>
    </form>
  );
}

function RuleEditor({ rule, hasAccounts, onChange, onRemove }: { rule: RuleDraft; hasAccounts: boolean; onChange: (patch: Partial<RuleDraft>) => void; onRemove: () => void }) {
  return (
    <fieldset className="space-y-4 rounded-card border border-border p-4">
      <legend className="sr-only">{rule.name}</legend>
      <div className="flex items-end gap-2">
        <Input label="اسم القاعدة" wrapperClassName="flex-1" maxLength={80} required value={rule.name} onChange={(event) => onChange({ name: event.target.value })} />
        <Button type="button" variant="ghost" size="icon" className="text-danger" aria-label={`حذف ${rule.name}`} onClick={onRemove}><Trash2 aria-hidden /></Button>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <TermsInput label="كلّ هذه الكلمات (و)" hint="يجب أن ترد كلّها في المنشور." value={rule.allTerms} onChange={(allTerms) => onChange({ allTerms })} />
        <TermsInput label="أيٌّ من هذه الكلمات (أو)" hint="تكفي واحدة منها." value={rule.anyTerms} onChange={(anyTerms) => onChange({ anyTerms })} />
        <div className="space-y-2">
          <TermsInput label="الوسوم" prefix="#" hint="مطابقة تامة للوسم: #دمشق لا يطابق #دمشق_اليوم." value={rule.hashtags} onChange={(hashtags) => onChange({ hashtags })} />
          {rule.hashtags.length > 1 && <Checkbox label="يجب أن ترد كلّ الوسوم معاً" checked={rule.hashtagsAll} onChange={(event) => onChange({ hashtagsAll: event.target.checked })} />}
        </div>
        <TermsInput label="كلمات مستبعدة" hint="ورود أيٍّ منها يمنع الربط." value={rule.excludeTerms} onChange={(excludeTerms) => onChange({ excludeTerms })} />
      </div>
      {isEmptyRule(rule) ? (
        <Checkbox
          label="اقتراح كلّ منشورات الحسابات المختارة في فترة الحملة"
          description={hasAccounts ? 'بلا كلمات ولا وسوم، وتنتظر كلّها مراجعتك. وبلا هذا الخيار لا تُحفظ القاعدة الفارغة.' : 'اختر حساباً واحداً على الأقل، أو اكتب كلمة أو وسماً.'}
          disabled={!hasAccounts} checked={rule.accountsOnly && hasAccounts} onChange={(event) => onChange({ accountsOnly: event.target.checked })}
        />
      ) : <Checkbox
        label="اعتماد تلقائي للمطابقات الدقيقة"
        description="يشمل الوسم المطابق تماماً والعبارة من كلمتين فأكثر. وما سوى ذلك ينتظر مراجعتك."
        checked={rule.autoApprove} onChange={(event) => onChange({ autoApprove: event.target.checked })}
      />}
    </fieldset>
  );
}

function AccountsPicker({ accounts, groups, value, onChange }: {
  accounts: NonNullable<ReturnType<typeof useCampaignOptions>['data']>['accounts'];
  groups: { id: string; name: string }[];
  value: Map<string, CampaignAccountRole>;
  onChange: (value: Map<string, CampaignAccountRole>) => void;
}) {
  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState('');
  const [group, setGroup] = useState('');
  const platforms = [...new Map(accounts.map((account) => [account.platform.id, account.platform.name]))];
  const needle = query.trim().toLowerCase();
  const shown = accounts
    .filter((account) =>
      (!platform || account.platform.id === platform) && (!group || account.groupId === group)
      && (!needle || account.name.toLowerCase().includes(needle) || account.username?.toLowerCase().includes(needle)))
    // المختار أوّلاً: من فتح التعديل يرى حسابات حملته لا أوّل الأبجدية
    .sort((a, b) => Number(value.has(b.id)) - Number(value.has(a.id)));
  const update = (change: (next: Map<string, CampaignAccountRole>) => void) => { const next = new Map(value); change(next); onChange(next); };

  return (
    <Card>
      <CardHeader
        title="الحسابات والمنصات"
        description="يُحصر الربط التلقائي بهذه الحسابات. وبلا اختيار يشمل كلّ الحسابات المتاحة."
        action={<Badge tone={value.size > 0 ? 'primary' : 'neutral'}>المختارة: {formatNumber(value.size)}</Badge>}
      />
      <CardBody className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Input type="search" icon={Search} aria-label="بحث في الحسابات" placeholder="اسم الحساب أو معرّفه" value={query} onChange={(event) => setQuery(event.target.value)} />
          <Select aria-label="المنصة" value={platform} onChange={(event) => setPlatform(event.target.value)}>
            <option value="">كلّ المنصات</option>
            {platforms.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
          <Select aria-label="التصنيف" value={group} onChange={(event) => setGroup(event.target.value)}>
            <option value="">كلّ التصنيفات</option>
            {groups.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" disabled={shown.length === 0} onClick={() => update((next) => shown.forEach((account) => next.has(account.id) || next.set(account.id, 'OFFICIAL')))}>
            اختيار المعروض ({formatNumber(shown.length)})
          </Button>
          {value.size > 0 && <Button type="button" variant="ghost" size="sm" onClick={() => onChange(new Map())}>إلغاء الاختيار</Button>}
        </div>
        <ul className="max-h-96 divide-y divide-border overflow-y-auto rounded-card border border-border">
          {shown.map((account) => {
            const role = value.get(account.id);
            return (
              <li key={account.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
                <label className="flex min-h-control-compact min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm">
                  <input
                    type="checkbox" checked={role !== undefined} className="h-4 w-4 shrink-0 accent-[var(--primary)]"
                    onChange={() => update((next) => { if (!next.delete(account.id)) next.set(account.id, 'OFFICIAL'); })}
                  />
                  <span className="min-w-0 truncate font-medium">{account.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{account.platform.name}</span>
                </label>
                {role && (
                  <Segmented
                    size="sm" label={`دور ${account.name}`} value={role} onChange={(next) => update((map) => map.set(account.id, next))}
                    options={(Object.keys(ACCOUNT_ROLE) as CampaignAccountRole[]).map((key) => ({ value: key, label: ACCOUNT_ROLE[key] }))}
                  />
                )}
              </li>
            );
          })}
          {shown.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">لا حساب مطابق.</li>}
        </ul>
      </CardBody>
    </Card>
  );
}
