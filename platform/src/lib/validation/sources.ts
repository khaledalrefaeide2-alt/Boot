import { z } from 'zod';
import { AUTO_INTERVALS } from '@/lib/domain/constants';
import { optionalString, paginationSchema, requiredString, urlSchema } from './common';

export const entityStatusSchema = z.enum(['ACTIVE', 'INACTIVE']);

/** معرّف Apify Actor: username~actor-name أو معرّف قصير */
export const actorIdSchema = z
  .string()
  .trim()
  .max(120, 'معرّف الـ Actor أطول من الحد المسموح')
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._~-]*(~[A-Za-z0-9][A-Za-z0-9._-]*)?$/,
    'صيغة معرّف الـ Actor غير صحيحة — مثال: apify~facebook-posts-scraper',
  );

// ============================ المنصات ============================

export const createPlatformSchema = z.object({
  code: requiredString('رمز المنصة', 40)
    .regex(/^[a-z0-9_-]+$/, 'الرمز بأحرف لاتينية صغيرة وأرقام وشرطات فقط')
    .transform((value) => value.toLowerCase()),
  name: requiredString('اسم المنصة', 80),
  icon: optionalString(40),
  color: optionalString(20),
  status: entityStatusSchema.default('ACTIVE'),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
  defaultActorId: actorIdSchema.optional().or(z.literal('')).transform((v) => v || null),
  defaultActorInput: z.record(z.string(), z.unknown()).nullable().optional(),
});

export const updatePlatformSchema = createPlatformSchema.partial().omit({ code: true });

// ============================ الحسابات ============================

export const accountTypeSchema = z.enum(['PAGE', 'PROFILE', 'GROUP', 'CHANNEL', 'OTHER']);
export const accountOwnershipSchema = z.enum(['OWNED', 'EXTERNAL']);
export const accountVisibilitySchema = z.enum(['PUBLIC', 'PRIVATE']);

export const createAccountSchema = z.object({
  platformId: requiredString('المنصة', 64),
  name: requiredString('اسم الحساب', 160),
  username: optionalString(120),
  url: urlSchema,
  externalId: optionalString(120),
  /*
   * المجموعة اختيارية ونصّها الفارغ يصير null صراحةً.
   *
   * قائمة اختيار خالية تُرسل '' لا undefined، و'' كمعرّف أجنبي يفشل على
   * قيد المفتاح الأجنبي برسالة قاعدة بيانات لا يفهمها المستخدم. فالتحويل
   * هنا لا في المكوّن: كل مسار يصل إلى هذا المخطط يُحمى، لا النموذج وحده.
   */
  groupId: optionalString(64).transform((v) => v || null),
  type: accountTypeSchema.default('PAGE'),
  ownership: accountOwnershipSchema.default('EXTERNAL'),
  visibility: accountVisibilitySchema.default('PUBLIC'),
  language: optionalString(10),
  country: optionalString(80),
  status: entityStatusSchema.default('ACTIVE'),
  isActive: z.boolean().default(true),
  extractionWindowDays: z.coerce.number().int().min(1).max(365).default(30),
  extractionIntervalMinutes: z.coerce.number().int().min(0).max(10080).default(0),
  maxItemsPerRun: z.coerce.number().int().min(1).max(1000).default(100),
  actorIdOverride: actorIdSchema.optional().or(z.literal('')).transform((v) => v || null),
  followersCount: z.coerce.number().int().min(0).nullable().optional(),
  /*
   * صورة الحساب تُملأ تلقائياً من الاستخراج، وتبقى قابلة للضبط يدوياً:
   * المشغّل قد لا يُرجعها أصلاً، ولا يُترك العرض معلّقاً على ما لا نملكه.
   */
  avatarUrl: z
    .string()
    .trim()
    .max(600)
    .url('رابط الصورة غير صالح')
    .optional()
    .or(z.literal(''))
    .transform((value) => value || null),
  notes: optionalString(1000),
  keywordIds: z.array(z.string().trim().max(64)).max(100).default([]),
});

export const updateAccountSchema = createAccountSchema.partial();

export const listAccountsSchema = paginationSchema.extend({
  q: z.string().trim().max(160).optional(),
  platformId: z.string().trim().max(64).optional(),
  groupId: z.string().trim().max(64).optional(),
  status: entityStatusSchema.optional(),
  ownership: accountOwnershipSchema.optional(),
  type: accountTypeSchema.optional(),
  isActive: z.enum(['true', 'false']).optional(),
  sort: z.enum(['createdAt', 'name', 'lastExtractedAt']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

/** سقف الدفعة الواحدة في الإسناد الجماعي */
export const MAX_GROUP_ASSIGN_BATCH = 500;

/*
 * الإسناد الجماعي لمجموعة.
 *
 * `groupId` يقبل null صراحةً لأن «إزالة المجموعة» عمليةٌ مقصودة لا حقلٌ
 * منسيّ: لو جعلناه اختيارياً وحده لاستحال التفريق بين «انزع المجموعة»
 * و«لا تلمس المجموعة»، وكلاهما يصل إلى الخادم كحقل غائب.
 *
 * والسقف ليس تجميلاً: الطلب يفتح تعديلاً واحداً على كل المعرّفات، ومصفوفة
 * بلا حدّ تعني استعلاماً يكبر بقدر ما يرسله العميل.
 */
export const bulkAssignGroupSchema = z.object({
  accountIds: z
    .array(z.string().trim().min(1).max(64))
    .min(1, 'اختر حساباً واحداً على الأقل')
    .max(MAX_GROUP_ASSIGN_BATCH, `لا يمكن إسناد أكثر من ${MAX_GROUP_ASSIGN_BATCH} حساباً في دفعة واحدة`),
  groupId: z
    .string()
    .trim()
    .max(64)
    .nullable()
    // القائمة المنسدلة ترسل '' عند اختيار «بلا مجموعة»، وهي null في القاعدة
    .transform((value) => value || null),
});

export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;
export type CreatePlatformInput = z.infer<typeof createPlatformSchema>;
export type BulkAssignGroupInput = z.infer<typeof bulkAssignGroupSchema>;

/*
 * ضبط سقف المنشورات لعدّة حسابات دفعةً واحدة.
 *
 * السقف هو حاجز الفوترة على Apify: كلّ تشغيل يدفع بعدد ما يجلب. وضبطه
 * حساباً حساباً على أربعين حساباً أربعون فتحاً لنافذة وأربعون حفظاً —
 * فيُترك على قيمته الافتراضية، وتُدفع فاتورةٌ لم يقصدها أحد.
 *
 * والحدّ الأعلى هو نفسه في النموذج المفرد (1000). ولو اختلفا لأمكن
 * تجاوز حدّ الشاشة من الدفعة — وهو باب يُفتح بلا أن ينتبه أحد.
 */
export const bulkExtractionSettingsSchema = z.object({
  accountIds: z
    .array(z.string().trim().min(1).max(64))
    .min(1, 'اختر حساباً واحداً على الأقل')
    .max(
      MAX_GROUP_ASSIGN_BATCH,
      `لا يمكن تعديل أكثر من ${MAX_GROUP_ASSIGN_BATCH} حساباً في دفعة واحدة`,
    ),
  maxItemsPerRun: z.coerce
    .number()
    .int()
    .min(1, 'أقلّ قيمة منشور واحد')
    .max(1000, 'أقصى قيمة ألف منشور في التشغيل الواحد'),
});

/*
 * تحويل عدّة حسابات بين السحب التلقائي واليدوي.
 *
 * المدة من القائمة المعروضة لا أيّ رقم: الدفعة تصل إلى خمسمئة حساب، ودقيقة
 * واحدة بدل ساعة تُكتب في طلبٍ مباشر تعني فاتورة بستّين ضعفاً.
 */
export const bulkScheduleSchema = z.object({
  accountIds: bulkExtractionSettingsSchema.shape.accountIds,
  /** صفر = يدوي فقط */
  extractionIntervalMinutes: z
    .number()
    .refine(
      (value) => value === 0 || AUTO_INTERVALS.some((interval) => interval.value === value),
      'مدة التكرار غير متاحة',
    ),
});

export type BulkExtractionSettingsInput = z.infer<typeof bulkExtractionSettingsSchema>;
