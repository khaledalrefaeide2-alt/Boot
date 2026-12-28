import { z } from 'zod';
import { RANGE_VALUES } from '@/lib/validation/common';

/*
 * بطاقة الروابط التي يجمعها المساعد.
 *
 * ★ المحفوظ وصفُ البحث لا قائمةُ الروابط.
 *
 *   القائمة قد تبلغ آلافاً، فحفظُها يضخّم صفّ الرسالة، ومرورُها على النموذج
 *   يُدفع ثمنه رمزاً رمزاً ثم يختصرها أو يخطئ في حرفٍ من رابط. والوصف يُعاد
 *   تنفيذه بصلاحية من يفتح البطاقة وقت فتحها — فمن ضاق نطاقه بعد السؤال لا
 *   يرى ما كان يراه.
 */

/** سقف ما يُنسخ دفعةً واحدة */
export const MAX_COPIED_LINKS = 5000;

const viewSchema = z.object({
  label: z.string(),
  /** سطرٌ بقواعد شاشة المنشورات، فالبطاقة والشاشة وExcel تبحث البحث نفسه */
  q: z.string(),
  count: z.number(),
  /** `similar`: لفظٌ اقترحه المساعد ولم يكتبه السائل */
  kind: z.enum(['all', 'asked', 'similar']),
});

export const linkCollectionSchema = z.object({
  views: z.array(viewSchema).min(1),
  filters: z.object({
    range: z.enum(RANGE_VALUES),
    from: z.string().optional(),
    to: z.string().optional(),
    accountId: z.array(z.string()).optional(),
    platformId: z.string().optional(),
    sentiment: z.string().optional(),
  }),
});

export type LinkView = z.infer<typeof viewSchema>;
export type LinkCollection = z.infer<typeof linkCollectionSchema>;

/** البطاقات من `metadata` الرسالة — وما عداها فيها لا يخرج إلى المتصفّح */
export function readLinkCollections(metadata: unknown): LinkCollection[] {
  const links = (metadata as { links?: unknown } | null)?.links;
  if (!Array.isArray(links)) return [];
  return links.flatMap((item) => {
    const parsed = linkCollectionSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}
