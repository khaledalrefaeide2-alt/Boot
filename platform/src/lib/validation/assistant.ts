import { z } from 'zod';
import { ASSISTANT_LIMITS } from '@/lib/assistant/config';
import { MAX_ASSISTANT_IMAGE_BYTES, MAX_ASSISTANT_IMAGE_DATA_URL } from '@/lib/assistant/image-limits';
import { MEMORY_LIMITS } from '@/lib/assistant/memory-limits';

export function isAssistantImageDataUrl(value: string): boolean {
  if (value.length > MAX_ASSISTANT_IMAGE_DATA_URL) return false;
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2]!.length % 4 !== 0) return false;
  const bytes = Buffer.from(match[2]!, 'base64');
  if (bytes.length > MAX_ASSISTANT_IMAGE_BYTES) return false;
  if (match[1] === 'png') return bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (match[1] === 'jpeg') return bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
}

export const chatSchema = z.object({
  imageUrl: z.string().refine(isAssistantImageDataUrl, 'أرفق صورة PNG أو JPEG أو WebP لا تتجاوز 2 ميغابايت').optional(),
  conversationId: z.string().trim().max(64).optional(),
  message: z
    .string()
    .trim()
    .min(2, 'اكتب سؤالاً أوضح')
    .max(ASSISTANT_LIMITS.maxMessageChars, 'السؤال أطول من الحد المسموح'),
  /** نافذة التحليل بالأيام — يضبطها المستخدم من الواجهة */
  windowDays: z.coerce.number().int().min(1).max(90).default(ASSISTANT_LIMITS.defaultWindowDays),
  stream: z.boolean().default(true),
});

export const createConversationSchema = z.object({
  title: z.string().trim().max(120).optional(),
});

export type ChatInput = z.infer<typeof chatSchema>;

/*
 * تعليمات المستخدم المحفوظة.
 *
 * `scope` يُقبل في المدخل ويُحرَس في المسار: المستخدم العادي يُرسل
 * `GLOBAL` فيُردّ بـ403، ولا يُحذف الحقل من المخطّط — الحذف يجعل الطلب
 * ينجح صامتاً بنطاقٍ غير الذي طُلب، وهو أسوأ من الرفض الصريح.
 */
export const memoryKindSchema = z.enum(['WORK', 'REPORTING', 'CLASSIFICATION', 'GLOSSARY', 'GENERAL']);
export const memoryScopeSchema = z.enum(['USER', 'GLOBAL']);
export const memoryStatusSchema = z.enum(['ACTIVE', 'DISABLED', 'PENDING']);

export const createMemorySchema = z.object({
  title: z.string().trim().min(2, 'اكتب عنواناً أوضح').max(MEMORY_LIMITS.titleChars),
  content: z.string().trim().min(2, 'اكتب التعليمة').max(MEMORY_LIMITS.contentChars),
  kind: memoryKindSchema.default('GENERAL'),
  scope: memoryScopeSchema.default('USER'),
  priority: z.coerce.number().int().min(0).max(MEMORY_LIMITS.maxPriority).default(0),
  status: memoryStatusSchema.default('ACTIVE'),
});

/** التعديل جزئيّ: من غيّر الأولوية وحدها لا يُعيد إرسال المتن كله */
export const updateMemorySchema = createMemorySchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  'لا تغيير مُرسَل',
);

export type CreateMemoryInput = z.infer<typeof createMemorySchema>;
export type UpdateMemoryInput = z.infer<typeof updateMemorySchema>;
