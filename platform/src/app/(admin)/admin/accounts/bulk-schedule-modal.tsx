'use client';

import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CalendarClock, Hand } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/button-group';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/toast';
import { api, ApiClientError } from '@/lib/api-client';
import { AUTO_INTERVALS, extractionIntervalLabel } from '@/lib/domain/constants';
import { arabicPlural, formatNumber } from '@/lib/utils';

export interface ScheduleTarget {
  id: string;
  name: string;
  extractionIntervalMinutes: number;
  maxItemsPerRun: number;
  /** الحساب المعطّل لا يُجدول ولو كان تلقائياً */
  enabled: boolean;
}

interface BulkScheduleResponse {
  updated: number;
  skipped: number;
  changed: number;
  extractionIntervalMinutes: number;
}

type Mode = 'auto' | 'manual';

/** عدد الأسماء المعروضة قبل الاختصار */
const PREVIEW = 12;

/** أقلّ المدد كلفةً — من أراد أكثر اختاره، ولا يُدفع عنه بالافتراض */
const DEFAULT_INTERVAL = 1440;

const accountsPlural = (count: number) =>
  arabicPlural(count, { one: 'حساب', two: 'حساب', few: 'حسابات', many: 'حساباً' });

/** القيمة الأكثر تكراراً — وعند غيابها البديل */
function mostCommon(values: number[], fallback: number): number {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
}

/**
 * تحويل الحسابات المحدَّدة بين السحب التلقائي واليدوي.
 *
 * ★ النافذة تفتح على الحالة القائمة، والزرّ معطّل ما لم يتغيّر شيء.
 *
 *   «تلقائي» قرارٌ يُدفع كل يوم إلى أن يُلغى. ولو فُتحت عليه جاهزاً لكفت
 *   ضغطة واحدة غير مقصودة لتشغيل أربعين حساباً كل ست ساعات.
 *
 * ★ والكلفة تُعرض قبل التطبيق بعدد التشغيلات والمنشورات في اليوم.
 */
export function BulkScheduleModal({
  targets,
  open,
  onClose,
  onSaved,
}: {
  targets: ScheduleTarget[];
  open: boolean;
  onClose: () => void;
  onSaved: (extractionIntervalMinutes: number) => void;
}) {
  const toast = useToast();
  const [mode, setMode] = useState<Mode>('manual');
  const [interval, setInterval] = useState(DEFAULT_INTERVAL);

  useEffect(() => {
    if (!open || targets.length === 0) return;
    const current = targets.map((target) => target.extractionIntervalMinutes);
    setMode(mostCommon(current, 0) > 0 ? 'auto' : 'manual');
    const offered = current.filter((value) => AUTO_INTERVALS.some((item) => item.value === value));
    setInterval(mostCommon(offered, DEFAULT_INTERVAL));
  }, [open, targets]);

  const next = mode === 'auto' ? interval : 0;
  const changing = targets.filter((target) => target.extractionIntervalMinutes !== next).length;
  const autoNow = targets.filter((target) => target.extractionIntervalMinutes > 0).length;
  const disabled = targets.filter((target) => !target.enabled).length;

  const running = targets.filter((target) => target.enabled);
  const runsPerDay = (running.length * 1440) / interval;
  const postsPerDay =
    (running.reduce((sum, target) => sum + target.maxItemsPerRun, 0) * 1440) / interval;

  const mutation = useMutation({
    mutationFn: () =>
      api.post<BulkScheduleResponse>('/api/accounts/bulk-schedule', {
        accountIds: targets.map((target) => target.id),
        extractionIntervalMinutes: next,
      }),
    onSuccess: (data) => {
      toast.success(
        data.extractionIntervalMinutes === 0
          ? 'صار السحب يدوياً'
          : `صار السحب تلقائياً ${extractionIntervalLabel(data.extractionIntervalMinutes)}`,
        `تغيّر ${formatNumber(data.changed)} ${accountsPlural(data.changed)}` +
          (data.skipped > 0 ? ` — و${formatNumber(data.skipped)} غير متاحة لك لم تُعدَّل` : ''),
      );
      onSaved(data.extractionIntervalMinutes);
      onClose();
    },
    onError: (error) =>
      toast.error('تعذّر الحفظ', error instanceof ApiClientError ? error.message : undefined),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title="السحب التلقائي أو اليدوي"
      description={`ستُطبَّق على ${formatNumber(targets.length)} ${accountsPlural(targets.length)}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            إلغاء
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            disabled={changing === 0 || mutation.isPending}
            loading={mutation.isPending}
          >
            {mode === 'auto' ? 'اجعلها تلقائية' : 'اجعلها يدوية'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <p className="text-sm text-muted-foreground">
          الآن: <span className="num font-semibold text-foreground">{formatNumber(autoNow)}</span>{' '}
          تلقائي و
          <span className="num font-semibold text-foreground">
            {formatNumber(targets.length - autoNow)}
          </span>{' '}
          يدوي.
        </p>

        <Segmented<Mode>
          label="طريقة السحب"
          value={mode}
          onChange={setMode}
          options={[
            {
              value: 'auto',
              label: (
                <>
                  <CalendarClock aria-hidden />
                  تلقائي
                </>
              ),
            },
            {
              value: 'manual',
              label: (
                <>
                  <Hand aria-hidden />
                  يدوي
                </>
              ),
            },
          ]}
        />

        {mode === 'auto' ? (
          <div className="space-y-3">
            <p className="text-sm font-medium">كم مرة يُسحب كل حساب؟</p>
            <Segmented
              label="مدة التكرار"
              variant="pills"
              value={String(interval)}
              onChange={(value) => setInterval(Number(value))}
              options={AUTO_INTERVALS.map((item) => ({
                value: String(item.value),
                label: item.label,
              }))}
            />
            <Alert tone="warning" title="الكلفة المتوقعة">
              نحو <span className="num font-semibold">{formatNumber(runsPerDay)}</span> عملية سحب في
              اليوم، بحدّ أقصى{' '}
              <span className="num font-semibold">{formatNumber(postsPerDay)}</span> منشور. كل عملية
              تُحتسب على رصيد Apify، ويمكنك خفضها بمدة أطول أو بسقف منشورات أقل.
            </Alert>
            <p className="text-xs text-muted-foreground">
              يبدأ السحب خلال دقائق للحسابات التي مضت مدتها، على دفعات متتالية.
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            لن يُسحب أي منشور من هذه الحسابات إلا حين تضغط «استخراج» بنفسك. والعملية الجارية الآن
            تكتمل.
          </p>
        )}

        {mode === 'auto' && disabled > 0 && (
          <Alert tone="info" title={`حسابات معطّلة ضمن المحدَّد: ${formatNumber(disabled)}`}>
            لن تُسحب تلقائياً حتى تُفعَّل من «تعديل».
          </Alert>
        )}

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">الحسابات المحدَّدة</p>
          <ul className="flex flex-wrap gap-1.5">
            {targets.slice(0, PREVIEW).map((target) => (
              <li key={target.id}>
                <Badge tone="neutral" size="sm">
                  {target.name}
                  <span className="text-subtle-foreground">
                    ({extractionIntervalLabel(target.extractionIntervalMinutes)})
                  </span>
                </Badge>
              </li>
            ))}
            {targets.length > PREVIEW && (
              <li>
                <Badge tone="neutral" size="sm">
                  <span className="num">+{formatNumber(targets.length - PREVIEW)}</span> أخرى
                </Badge>
              </li>
            )}
          </ul>
        </div>
      </div>
    </Modal>
  );
}
