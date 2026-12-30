import { z } from 'zod';
import { CAMPAIGN_METRIC_KEYS, type CampaignMetric } from '@/lib/domain/campaigns';
import { daysBetween } from '@/lib/domain/time-zone';
import { MAX_LINKS_PER_BATCH } from '@/lib/domain/post-link';
import { cuidSchema, optionalString, paginationSchema, requiredString, urlSchema } from './common';

/** أقصى مدة: رسمٌ يومي لأطول منها لا يُقرأ، وفحصها يمرّ على أرشيفٍ كامل */
export const MAX_CAMPAIGN_DAYS = 1096;

export const daySchema = z.string({ message: 'التاريخ مطلوب' }).date('التاريخ غير صالح');
const optionalDay = daySchema.nullable().optional().or(z.literal('')).transform((value) => value || null);

const terms = (max = 30) =>
  z.array(z.string().trim().min(2, 'الكلمة أقصر من حرفين').max(120, 'الكلمة أطول من 120 حرفاً'))
    .max(max, `الحدّ ${max} كلمة في الخانة`)
    .default([])
    .transform((list) => [...new Set(list)]);

const statusSchema = z.enum(['PLANNING', 'ACTIVE', 'COMPLETED']);

const ruleSchema = z.object({
  id: cuidSchema.optional(),
  name: requiredString('اسم القاعدة', 80),
  allTerms: terms(),
  anyTerms: terms(),
  hashtags: terms().transform((list) => [...new Set(list.map((tag) => tag.replace(/^#+/, '').trim()).filter(Boolean))]),
  hashtagsAll: z.boolean().default(false),
  excludeTerms: terms(),
  autoApprove: z.boolean().default(false),
});

const kpiSchema = z.object({
  id: cuidSchema.optional(),
  metric: z.enum(CAMPAIGN_METRIC_KEYS as [CampaignMetric, ...CampaignMetric[]]),
  label: requiredString('اسم المؤشر', 80),
  unit: optionalString(30),
  target: z.coerce.number({ message: 'المستهدف رقم' }).positive('المستهدف أكبر من صفر').max(1e12, 'المستهدف أكبر من المعقول'),
});

export const campaignSchema = z
  .object({
    name: requiredString('اسم الحملة', 160),
    description: optionalString(2000),
    objectives: optionalString(4000),
    department: optionalString(160),
    teams: z.array(z.string().trim().min(1).max(80)).max(20, 'الحدّ 20 فريقاً').default([]).transform((list) => [...new Set(list)]),
    status: statusSchema,
    startDate: daySchema,
    endDate: daySchema,
    managerId: cuidSchema.nullable().default(null),
    accounts: z
      .array(z.object({ accountId: cuidSchema, role: z.enum(['OFFICIAL', 'PARTNER']) }))
      .max(1000, 'الحدّ 1000 حساب')
      .default([]),
    rules: z.array(ruleSchema).max(20, 'الحدّ 20 قاعدة').default([]),
    kpis: z.array(kpiSchema).max(20, 'الحدّ 20 مؤشراً').default([]),
  })
  .superRefine((value, ctx) => {
    if (value.endDate < value.startDate) {
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'تاريخ النهاية قبل البداية' });
    } else if (daysBetween(value.startDate, value.endDate) > MAX_CAMPAIGN_DAYS) {
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'مدة الحملة أطول من ثلاث سنوات' });
    }
    const metrics = value.kpis.filter((kpi) => kpi.metric !== 'CUSTOM').map((kpi) => kpi.metric);
    if (new Set(metrics).size < metrics.length) {
      ctx.addIssue({ code: 'custom', path: ['kpis'], message: 'المؤشر الواحد مرّة واحدة. للمؤشرات الأخرى اختر «مخصّص»' });
    }
    value.rules.forEach((rule, index) => {
      if (rule.allTerms.length + rule.anyTerms.length + rule.hashtags.length === 0 && value.accounts.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['rules', index], message: `القاعدة «${rule.name}» بلا كلمة ولا وسم، والحملة بلا حسابات: ستشمل كلّ ما في المنصة` });
      }
    });
  });

export type CampaignInput = z.infer<typeof campaignSchema>;

export const listCampaignsSchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: statusSchema.optional(),
  department: z.string().trim().max(160).optional(),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  archived: z.enum(['true', 'false']).default('false'),
});

const idList = z.array(cuidSchema).min(1, 'اختر منشوراً واحداً على الأقل').max(500, 'الحدّ 500 منشور في المرّة');

export const linkPostsSchema = z.object({ postIds: idList, restoreExcluded: z.boolean().default(false) });

export const decidePostsSchema = z.union([
  z.object({ postIds: idList, status: z.enum(['APPROVED', 'EXCLUDED']), restoreExcluded: z.boolean().default(false) }),
  /** كلّ المقترحات المنتظرة دفعةً واحدة */
  z.object({ allPending: z.literal(true), status: z.enum(['APPROVED', 'EXCLUDED']) }),
  z.object({ postIds: idList, materialId: cuidSchema.nullable() }),
]);

const many = z.union([z.string(), z.array(z.string())]).optional()
  .transform((value) => (value ? [value].flat().filter(Boolean).slice(0, 300) : []));

export const campaignPostsSchema = paginationSchema.extend({
  status: z.enum(['APPROVED', 'PENDING', 'EXCLUDED']).default('APPROVED'),
  method: z.enum(['AUTO', 'MANUAL', 'URL', 'EXCEL']).optional(),
  platformId: z.string().max(64).optional(),
  accountId: z.string().max(64).optional(),
  q: z.string().trim().max(200).optional(),
  sort: z.enum(['publishedAt', 'engagement', 'linkedAt']).default('publishedAt'),
});

export const campaignStatsSchema = z.object({
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  compareFrom: z.string().date().optional(),
  compareTo: z.string().date().optional(),
  platformId: many,
  accountId: many,
});

export const urlsSchema = z.object({
  mode: z.enum(['preview', 'commit']),
  links: z
    .array(z.object({
      line: z.number().int().min(1).max(100_000),
      value: z.string().max(2048),
      accountId: cuidSchema.nullable().optional(),
    }))
    .min(1, 'الصق رابطاً واحداً على الأقل')
    .max(MAX_LINKS_PER_BATCH, `الحدّ ${MAX_LINKS_PER_BATCH} رابط في المرّة`),
  extractMissing: z.boolean().default(false),
  restoreExcluded: z.boolean().default(false),
});

export const urlDecisionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve'), ids: z.array(cuidSchema).min(1).max(MAX_LINKS_PER_BATCH) }),
  z.object({ action: z.literal('reject'), ids: z.array(cuidSchema).min(1).max(MAX_LINKS_PER_BATCH) }),
  z.object({ action: z.literal('assign'), id: cuidSchema, accountId: cuidSchema }),
]);

export const kpiValueSchema = z.object({
  kpiId: cuidSchema,
  /** `null` تمحو القيمة: «غير متاح» لا صفر */
  value: z.coerce.number({ message: 'القيمة رقم' }).min(0, 'القيمة لا تكون سالبة').max(1e15).nullable(),
  source: optionalString(200),
}).refine(({ value, source }) => value === null || source, { message: 'مصدر القيمة مطلوب', path: ['source'] });

// ══════════ خطة العمل ══════════

const phase = z.object({
  kind: z.literal('phase'),
  name: requiredString('اسم المرحلة', 120),
  description: optionalString(1000),
  startDate: optionalDay,
  endDate: optionalDay,
});
const material = z.object({
  kind: z.literal('material'),
  title: requiredString('اسم المادة', 200),
  materialKind: optionalString(60),
  status: z.enum(['REQUIRED', 'IN_PROGRESS', 'READY', 'PUBLISHED']).default('REQUIRED'),
  dueDate: optionalDay,
  phaseId: cuidSchema.nullable().default(null),
  assigneeId: cuidSchema.nullable().default(null),
  url: urlSchema.nullable().optional().or(z.literal('')).transform((value) => value || null),
  notes: optionalString(1000),
});
const task = z.object({
  kind: z.literal('task'),
  title: requiredString('عنوان المهمة', 200),
  description: optionalString(2000),
  status: z.enum(['TODO', 'IN_PROGRESS', 'BLOCKED', 'DONE']).default('TODO'),
  startDate: optionalDay,
  dueDate: optionalDay,
  phaseId: cuidSchema.nullable().default(null),
  assigneeId: cuidSchema.nullable().default(null),
  team: optionalString(80),
  result: optionalString(2000),
});

export const planItemSchema = z.discriminatedUnion('kind', [phase, material, task]);
export type PlanItemInput = z.infer<typeof planItemSchema>;
export const planUpdateSchema = z.object({ id: cuidSchema, item: planItemSchema });
export const planDeleteSchema = z.object({ kind: z.enum(['phase', 'material', 'task']), id: cuidSchema });
/** ما يعدّله صاحب المهمة في مهمّته */
export const taskProgressSchema = z.object({
  taskId: cuidSchema,
  status: z.enum(['TODO', 'IN_PROGRESS', 'BLOCKED', 'DONE']),
  result: optionalString(2000),
});

// ══════════ التقارير ══════════

export const createReportSchema = z
  .object({
    type: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'FINAL', 'CUSTOM']),
    /** يومٌ داخل الفترة — لليومي والأسبوعي والشهري */
    anchor: z.string().date().optional(),
    from: z.string().date().optional(),
    to: z.string().date().optional(),
    platformIds: z.array(cuidSchema).max(50).default([]),
    accountIds: z.array(cuidSchema).max(300).default([]),
    title: optionalString(200),
  })
  .refine((value) => value.type !== 'CUSTOM' || (value.from && value.to && value.from <= value.to), {
    message: 'حدّد بداية الفترة ونهايتها', path: ['from'],
  });

const narrativeText = z.string().trim().max(6000, 'النصّ أطول من 6000 حرف');
export const updateReportSchema = z.object({
  title: requiredString('عنوان التقرير', 200).optional(),
  narrative: z.object({ summary: narrativeText, notes: narrativeText, recommendations: narrativeText }).partial().optional(),
});

export const scheduleSchema = z.object({
  schedules: z
    .array(z.object({
      type: z.enum(['DAILY', 'WEEKLY', 'MONTHLY']),
      isEnabled: z.boolean(),
      hour: z.number().int().min(0).max(23),
      weekday: z.number().int().min(0).max(6).default(0),
      monthDay: z.number().int().min(1).max(28).default(1),
    }))
    .max(3),
});
