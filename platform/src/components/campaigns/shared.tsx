'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { api, ApiClientError } from '@/lib/api-client';
import { cn, formatDate, formatNumber } from '@/lib/utils';
import type { CampaignStatus } from '@/lib/domain/campaigns';
import type { CampaignDetail } from '@/lib/campaigns/service';

/** ما تختاره النماذج — وهو ما في نطاق المستخدم وحده */
export interface CampaignOptions {
  campaigns: { id: string; name: string; status: CampaignStatus }[];
  users: { id: string; name: string }[];
  accounts: {
    id: string; name: string; username: string | null; ownership: string; groupId: string | null;
    platform: { id: string; name: string; code: string };
  }[];
  groups: { id: string; name: string }[];
  quota: { cap: number; remaining: number };
  canExtract: boolean;
}

export const useCampaignOptions = (enabled = true) =>
  useQuery({ queryKey: ['campaigns', 'options'], queryFn: () => api.get<CampaignOptions>('/api/campaigns/options'), enabled, staleTime: 60_000 });

export const campaignKey = (id: string) => ['campaigns', 'detail', id] as const;

export const useCampaign = (id: string) =>
  useQuery({
    queryKey: campaignKey(id),
    queryFn: () => api.get<{ campaign: CampaignDetail }>(`/api/campaigns/${id}`).then((data) => data.campaign),
  });

export const errorText = (error: unknown) => (error instanceof ApiClientError ? firstDetail(error) ?? error.message : 'حدث خطأ غير متوقع');

/** أوّل خطأ حقلٍ من الخادم — أدلُّ من «البيانات المرسلة غير صالحة» */
function firstDetail(error: ApiClientError): string | null {
  if (error.status !== 400 || !error.details) return null;
  const [message] = Object.values(error.details);
  return typeof message === 'string' ? message : null;
}

/** كتابةٌ ثم إنعاش كلّ ما يخصّ الحملات، والخطأ يُقال كما جاء من الخادم */
export function useCampaignMutation<Input, Output>(
  run: (input: Input) => Promise<Output>,
  options: { success?: string | ((output: Output, input: Input) => string | null); onSuccess?: (output: Output, input: Input) => void; failure?: string } = {},
) {
  const toast = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (output, input) => {
      const message = typeof options.success === 'function' ? options.success(output, input) : options.success;
      if (message) toast.success(message);
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      options.onSuccess?.(output, input);
    },
    onError: (error) => toast.error(options.failure ?? 'لم يكتمل الإجراء', errorText(error)),
  });
}

/** بمسافةٍ لا تنكسر: بطاقة المؤشر تفصل ما بعد المسافة وحدةً أصغر */
export const MISSING = 'غير\u00a0متاح';
export const metricText = (value: number | null) => (value === null ? MISSING : formatNumber(Math.round(value * 10) / 10));

export function Period({ from, to, className }: { from: string; to: string; className?: string }) {
  return <span className={className}>{formatDate(from)} – {formatDate(to)}</span>;
}

/** النسبة بلا قيمةٍ لا تُرسم صفراً: شريطٌ فارغ يقول إخفاقاً لم يُقَس */
export function ProgressBar({ percent, label, className }: { percent: number | null; label: string; className?: string }) {
  if (percent === null) return null;
  const width = Math.max(0, Math.min(100, percent));
  return (
    <div
      role="progressbar" aria-label={label} aria-valuenow={Math.round(width)} aria-valuemin={0} aria-valuemax={100}
      className={cn('h-2 w-full overflow-hidden rounded-full bg-surface-3', className)}
    >
      <div className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out" style={{ width: `${width}%` }} />
    </div>
  );
}

/** الغلاف المرفوع، أو لوحة دمشق التي في هوية المنصة */
export function CampaignCover({ id, coverKey, className, eager }: { id: string; coverKey: string | null; className?: string; eager?: boolean }) {
  return (
    <img
      src={coverKey ? `/api/campaigns/${id}/cover?v=${coverKey}` : '/art/damascus.webp'}
      alt=""
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      className={cn('h-full w-full object-cover', !coverKey && 'object-left', className)}
    />
  );
}
