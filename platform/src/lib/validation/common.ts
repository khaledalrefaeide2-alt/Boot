import { z } from 'zod';
import { dayKey, endOfDay, startOfDay } from '@/lib/domain/time-zone';

/** نص عربي مطلوب مع اقتصاص المسافات */
export const requiredString = (field: string, max = 255) =>
  z
    .string({ message: `${field} مطلوب` })
    .trim()
    .min(1, `${field} مطلوب`)
    .max(max, `${field} أطول من الحد المسموح (${max} محرفاً)`);

export const optionalString = (max = 255) =>
  z
    .string()
    .trim()
    .max(max, `النص أطول من الحد المسموح (${max} محرفاً)`)
    .optional()
    .or(z.literal(''))
    .transform((value) => (value === '' || value === undefined ? null : value));

export const emailSchema = z
  .string({ message: 'البريد الإلكتروني مطلوب' })
  .trim()
  .toLowerCase()
  .min(1, 'البريد الإلكتروني مطلوب')
  .email('صيغة البريد الإلكتروني غير صحيحة')
  .max(255, 'البريد الإلكتروني أطول من الحد المسموح');

export const urlSchema = z
  .string({ message: 'الرابط مطلوب' })
  .trim()
  .min(1, 'الرابط مطلوب')
  .max(2048, 'الرابط أطول من الحد المسموح')
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'الرابط غير صالح — يجب أن يبدأ بـ http أو https');

export const passwordSchema = z
  .string({ message: 'كلمة المرور مطلوبة' })
  .min(10, 'يجب ألا تقل كلمة المرور عن 10 محارف')
  .max(128, 'كلمة المرور أطول من الحد المسموح')
  .refine((value) => /\d/.test(value), 'يجب أن تحتوي كلمة المرور على رقم واحد على الأقل')
  .refine((value) => /[^\d\s]/.test(value), 'يجب أن تحتوي كلمة المرور على حروف');

export const cuidSchema = z.string().trim().min(1, 'المعرّف مطلوب').max(64);

/** ترقيم الصفحات الموحّد لكل القوائم */
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});

/** ترتيب النتائج */
export const sortOrderSchema = z.enum(['asc', 'desc']).default('desc');

/*
 * قيم النطاق الزمني ومددها في موضع واحد.
 *
 * كانت المدد مكتوبة داخل resolveDateRange والقيم مكتوبة في مخططين ولائحة
 * خيارات ثالثة، فإضافة «آخر سنة» تعني تعديل أربعة مواضع يسقط أحدها بصمت:
 * المخطط يقبل القيمة، والدالة لا تعرف مدّتها، فتُرجع NaN يوماً ويصير
 * الفلتر بلا أثر.
 */
export const RANGE_DAYS = {
  today: 1,
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '180d': 180,
  '1y': 365,
  '2y': 730,
  '5y': 1825,
} as const;

export const RANGE_VALUES = [
  ...(Object.keys(RANGE_DAYS) as (keyof typeof RANGE_DAYS)[]),
  'custom',
  'all',
] as const;

/** نطاق زمني: قيمة جاهزة أو تواريخ مخصصة */
export const dateRangeSchema = z.object({
  range: z.enum(RANGE_VALUES).default('30d'),
  from: z.string().datetime().optional().or(z.string().date().optional()),
  to: z.string().datetime().optional().or(z.string().date().optional()),
});

export type DateRangeInput = z.infer<typeof dateRangeSchema>;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** تحويل النطاق الزمني إلى حدود فعلية — والأيام بتوقيت المنصة، انظر `domain/time-zone` */
export function resolveDateRange(input: DateRangeInput): { from: Date | null; to: Date | null } {
  const now = new Date();

  if (input.range === 'all') return { from: null, to: null };

  if (input.range === 'custom') {
    const from = input.from
      ? DATE_ONLY.test(input.from) ? startOfDay(input.from) : new Date(input.from)
      : null;
    const last = input.to
      ? DATE_ONLY.test(input.to) ? startOfDay(input.to) : new Date(input.to)
      : null;
    // النهاية يومها كلّه، ولو جاءت بساعة
    const to = last && !Number.isNaN(last.getTime()) ? endOfDay(dayKey(last)) : null;
    return {
      from: from && !Number.isNaN(from.getTime()) ? from : null,
      to,
    };
  }

  const from =
    input.range === 'today'
      ? startOfDay(dayKey(now))
      : new Date(now.getTime() - RANGE_DAYS[input.range] * 86_400_000);
  return { from, to: now };
}
