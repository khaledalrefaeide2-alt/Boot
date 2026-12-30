'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download, FileSpreadsheet } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/button-group';
import { Checkbox, FieldWrapper, Select, Textarea } from '@/components/ui/field';
import { LinkButton } from '@/components/ui/link-button';
import { Modal } from '@/components/ui/modal';
import { Table, TableWrapper, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { api } from '@/lib/api-client';
import { LINK_PLATFORM_LABELS, MAX_LINKS_PER_BATCH, splitLinks } from '@/lib/domain/post-link';
import { formatNumber, truncate } from '@/lib/utils';
import type { LinkRow, LinkRowState, SubmitResult } from '@/lib/campaigns/urls';
import { errorText, useCampaignMutation, useCampaignOptions } from './shared';

const STATES: Record<LinkRowState, { label: string; tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral' }> = {
  ready: { label: 'صالح للربط', tone: 'success' },
  suggested: { label: 'مقترح وسيُعتمد', tone: 'success' },
  linked: { label: 'مرتبط من قبل', tone: 'neutral' },
  excluded: { label: 'مستبعد سابقاً', tone: 'warning' },
  missing: { label: 'غير موجود', tone: 'info' },
  needs_account: { label: 'يلزم تحديد الحساب', tone: 'warning' },
  requested: { label: 'مطلوب من قبل', tone: 'neutral' },
  duplicate: { label: 'مكرر', tone: 'neutral' },
  invalid: { label: 'غير صالح', tone: 'danger' },
};

type Preview = { rows: LinkRow[]; quota: { cap: number; remaining: number } };

/** الروابط لصقاً أو من Excel: معاينةٌ لكلّ سطر، ثم تنفيذ، ثم نتيجةٌ بالعدد */
export function LinksDialog({ campaignId, onClose }: { campaignId: string; onClose: () => void }) {
  const options = useCampaignOptions();
  const [source, setSource] = useState<'paste' | 'excel'>('paste');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [accounts, setAccounts] = useState<Record<number, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [extractMissing, setExtractMissing] = useState(false);
  const [restoreExcluded, setRestoreExcluded] = useState(false);
  const [result, setResult] = useState<SubmitResult | null>(null);

  const values = splitLinks(text);
  const send = (mode: 'preview' | 'commit') => {
    // الملف بعد أن حُدّدت حساباته يُرسل روابط: الملف نفسه لا يحمل ما اختير هنا
    if (source === 'excel' && file && Object.keys(accounts).length === 0) {
      const form = new FormData();
      form.append('file', file);
      form.append('mode', mode);
      form.append('extractMissing', String(extractMissing));
      form.append('restoreExcluded', String(restoreExcluded));
      return api.upload(`/api/campaigns/${campaignId}/import`, form);
    }
    const links = (source === 'excel' ? preview?.rows.map((row) => ({ line: row.line, value: row.input })) ?? [] : values.map((value, index) => ({ line: index + 1, value })))
      .map((link) => ({ ...link, accountId: accounts[link.line] ?? null }));
    return api.post(`/api/campaigns/${campaignId}/urls`, { mode, links, extractMissing, restoreExcluded });
  };
  const inspect = useMutation({ mutationFn: () => send('preview') as Promise<Preview>, onSuccess: (data) => { setPreview(data); setExtractMissing(false); } });
  const commit = useCampaignMutation(() => send('commit') as Promise<{ result: SubmitResult }>, { failure: 'لم يكتمل التنفيذ', onSuccess: (data) => setResult(data.result) });

  const count = (...states: LinkRowState[]) => preview?.rows.filter((row) => states.includes(row.state)).length ?? 0;
  const missing = count('missing', 'needs_account');
  const actionable = count('ready', 'suggested') + (restoreExcluded ? count('excluded') : 0) + (extractMissing ? missing : 0);
  const reset = () => { setPreview(null); setAccounts({}); setRestoreExcluded(false); };
  const canExtract = options.data?.canExtract ?? false;

  return (
    <Modal
      open onClose={onClose} size="xl" title="إضافة منشورات بالروابط أو من Excel"
      description="تُعاين كلّ الأسطر قبل التنفيذ، ولا يتغيّر شيء قبل موافقتك."
      footer={
        result ? <Button onClick={onClose}>تم</Button> : preview ? (
          <>
            <Button variant="secondary" onClick={reset}>رجوع</Button>
            <Button disabled={actionable === 0} loading={commit.isPending} onClick={() => commit.mutate(undefined)}>تنفيذ ({formatNumber(actionable)})</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>إلغاء</Button>
            <Button
              loading={inspect.isPending} onClick={() => inspect.mutate()}
              disabled={source === 'paste' ? values.length === 0 || values.length > MAX_LINKS_PER_BATCH : !file}
            >
              معاينة
            </Button>
          </>
        )
      }
    >
      {result ? <Outcome result={result} /> : preview ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(Object.keys(STATES) as LinkRowState[]).filter((state) => count(state) > 0).map((state) => (
              <Badge key={state} tone={STATES[state].tone}>{STATES[state].label}: {formatNumber(count(state))}</Badge>
            ))}
          </div>
          {missing > 0 && (
            <Checkbox
              checked={extractMissing} onChange={(event) => setExtractMissing(event.target.checked)}
              label={`طلب استخراج غير الموجود (${formatNumber(missing)})`}
              description={canExtract
                ? `سحب مدفوع عبر Apify. المتبقي من حدّ اليوم: ${formatNumber(preview.quota.remaining)} من ${formatNumber(preview.quota.cap)}، وما زاد ينتظر الموافقة.`
                : 'سيُرسل طلباً ينتظر موافقة من يملك صلاحية تشغيل الاستخراج.'}
            />
          )}
          {count('excluded') > 0 && (
            <Checkbox
              checked={restoreExcluded} onChange={(event) => setRestoreExcluded(event.target.checked)}
              label={`إعادة ما استُبعد سابقاً (${formatNumber(count('excluded'))})`} description="استبعدها أحد أعضاء الفريق من هذه الحملة. اختيارك يعيدها ويعتمدها."
            />
          )}
          <TableWrapper className="max-h-96 rounded-card border border-border">
            <Table>
              <THead><TR><TH>السطر</TH><TH>الرابط أو المنشور</TH><TH>المنصة</TH><TH>الحالة</TH><TH>إيضاح</TH></TR></THead>
              <TBody>
                {preview.rows.map((row) => (
                  <TR key={row.line}>
                    <TD className="num text-end">{row.line}</TD>
                    <TD className="max-w-72">
                      {row.text && <span className="line-clamp-2 text-sm">{row.text}</span>}
                      <span dir="ltr" className="block truncate text-start text-xs text-muted-foreground" title={row.input}>{truncate(row.url ?? row.input, 70)}</span>
                    </TD>
                    <TD className="text-xs">{row.platform ? LINK_PLATFORM_LABELS[row.platform] : '—'}</TD>
                    <TD><Badge size="sm" tone={STATES[row.state].tone}>{STATES[row.state].label}</Badge></TD>
                    <TD className="min-w-48 text-xs text-muted-foreground">
                      {row.state === 'needs_account' ? (
                        <Select aria-label={`حساب الرابط في السطر ${row.line}`} value={accounts[row.line] ?? ''} onChange={(event) => setAccounts((current) => ({ ...current, [row.line]: event.target.value }))}>
                          <option value="">اختر الحساب صاحب المنشور</option>
                          {options.data?.accounts.filter((account) => (account.platform.code === 'twitter' ? 'x' : account.platform.code) === row.platform)
                            .map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                        </Select>
                      ) : row.message || row.accountName || '—'}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrapper>
          {commit.isError && <Alert tone="danger" title={errorText(commit.error)} />}
        </div>
      ) : (
        <div className="space-y-4">
          <Segmented label="المصدر" value={source} onChange={setSource} options={[{ value: 'paste', label: 'لصق روابط' }, { value: 'excel', label: 'ملف Excel' }]} />
          {source === 'paste' ? (
            <Textarea
              label="روابط المنشورات" dir="ltr" rows={8} value={text} onChange={(event) => setText(event.target.value)}
              placeholder={'https://x.com/…/status/…\nhttps://www.facebook.com/…/posts/…'}
              hint={`رابط أو أكثر، كلٌّ في سطر. الحدّ ${formatNumber(MAX_LINKS_PER_BATCH)}. عدد ما لُصق: ${formatNumber(values.length)}`}
              error={values.length > MAX_LINKS_PER_BATCH ? `لصقت ${formatNumber(values.length)} رابطاً والحدّ ${formatNumber(MAX_LINKS_PER_BATCH)}` : null}
            />
          ) : (
            <FieldWrapper label="ملف Excel" htmlFor="campaign-links-file" hint="صيغة xlsx، وعمود عنوانه «الرابط».">
              <input
                id="campaign-links-file" type="file" accept=".xlsx" onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                className="block w-full cursor-pointer rounded-control border border-border-input bg-surface p-2 text-sm file:me-3 file:rounded-control file:border-0 file:bg-surface-2 file:px-3 file:py-1.5 file:font-semibold"
              />
              <LinkButton href="/api/campaigns/template" as="a" variant="link" className="mt-1"><Download aria-hidden />تنزيل قالب جاهز</LinkButton>
            </FieldWrapper>
          )}
          {inspect.isError && <Alert tone="danger" title="تعذّرت المعاينة">{errorText(inspect.error)}</Alert>}
        </div>
      )}
    </Modal>
  );
}

function Outcome({ result }: { result: SubmitResult }) {
  const lines = [
    ['رُبط بالحملة', result.links.linked + result.links.approved], ['أُرسل إلى الاستخراج', result.queued],
    ['بانتظار موافقة الاستخراج', result.needsApproval], ['بانتظار تحديد الحساب', result.needsAccount], ['مكرر', result.duplicates],
    ['غير صالح', result.invalid], ['مرتبط أو مطلوب من قبل', result.already + result.links.already], ['مستبعد ولم يُعد', result.links.excluded.length],
  ] as const;
  return (
    <div className="space-y-4">
      <Alert tone={result.overCap > 0 ? 'warning' : 'success'} title="اكتمل التنفيذ">
        {result.overCap > 0 && `تجاوز ${formatNumber(result.overCap)} رابطاً حدّ اليوم، وهو ينتظر الموافقة في «روابط قيد الاستخراج».`}
      </Alert>
      <ul className="divide-y divide-border rounded-card border border-border">
        {lines.filter(([, value]) => value > 0).map(([label, value]) => (
          <li key={label} className="flex items-center justify-between px-4 py-2.5 text-sm">
            <span className="flex items-center gap-2"><FileSpreadsheet className="h-4 w-4 text-subtle-foreground" aria-hidden />{label}</span><span className="num font-bold">{formatNumber(value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
