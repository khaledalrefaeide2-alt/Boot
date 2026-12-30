import { columnKey, dayColumn, daysBetween, shiftDay, todayKey, weekStart } from './time-zone';

/**
 * تعريفات الحملات المشتركة بين الخادم والواجهة: التسميات، والمؤشرات
 * ومعادلاتها، وحساب الفترات. بلا قاعدة ولا شبكة.
 */

export type CampaignStatus = 'PLANNING' | 'ACTIVE' | 'COMPLETED';
export type CampaignLinkStatus = 'APPROVED' | 'PENDING' | 'EXCLUDED';
export type CampaignLinkMethod = 'AUTO' | 'MANUAL' | 'URL' | 'EXCEL';
export type CampaignAccountRole = 'OFFICIAL' | 'PARTNER';
export type CampaignUrlStatus =
  | 'NEEDS_ACCOUNT' | 'NEEDS_APPROVAL' | 'QUEUED' | 'EXTRACTING' | 'LINKED' | 'NOT_FOUND' | 'FAILED' | 'REJECTED';
export type CampaignTaskStatus = 'TODO' | 'IN_PROGRESS' | 'BLOCKED' | 'DONE';
export type CampaignMaterialStatus = 'REQUIRED' | 'IN_PROGRESS' | 'READY' | 'PUBLISHED';
export type CampaignReportType = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'FINAL' | 'CUSTOM';

type Labelled = { label: string; tone: 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info' };

export const CAMPAIGN_STATUS: Record<CampaignStatus, Labelled> = {
  ACTIVE: { label: 'نشطة', tone: 'success' },
  PLANNING: { label: 'قيد التخطيط', tone: 'info' },
  COMPLETED: { label: 'مكتملة', tone: 'neutral' },
};

export const LINK_STATUS: Record<CampaignLinkStatus, Labelled> = {
  APPROVED: { label: 'معتمد', tone: 'success' },
  PENDING: { label: 'بانتظار المراجعة', tone: 'warning' },
  EXCLUDED: { label: 'مستبعد', tone: 'neutral' },
};

export const LINK_METHOD: Record<CampaignLinkMethod, string> = {
  AUTO: 'ربط تلقائي',
  MANUAL: 'إضافة يدوية',
  URL: 'إضافة برابط',
  EXCEL: 'استيراد Excel',
};

export const ACCOUNT_ROLE: Record<CampaignAccountRole, string> = {
  OFFICIAL: 'رسمي',
  PARTNER: 'متعاون',
};

export const URL_STATUS: Record<CampaignUrlStatus, Labelled> = {
  NEEDS_ACCOUNT: { label: 'يلزم تحديد الحساب', tone: 'warning' },
  NEEDS_APPROVAL: { label: 'بانتظار موافقة الاستخراج', tone: 'warning' },
  QUEUED: { label: 'في الطابور', tone: 'info' },
  EXTRACTING: { label: 'يُستخرج الآن', tone: 'info' },
  LINKED: { label: 'رُبط', tone: 'success' },
  NOT_FOUND: { label: 'لم يُعثر عليه', tone: 'danger' },
  FAILED: { label: 'تعذّر', tone: 'danger' },
  REJECTED: { label: 'مرفوض', tone: 'neutral' },
};

export const TASK_STATUS: Record<CampaignTaskStatus, Labelled> = {
  TODO: { label: 'لم تبدأ', tone: 'neutral' },
  IN_PROGRESS: { label: 'قيد التنفيذ', tone: 'info' },
  BLOCKED: { label: 'متعثّرة', tone: 'danger' },
  DONE: { label: 'منجزة', tone: 'success' },
};

export const MATERIAL_STATUS: Record<CampaignMaterialStatus, Labelled> = {
  REQUIRED: { label: 'مطلوبة', tone: 'warning' },
  IN_PROGRESS: { label: 'قيد الإعداد', tone: 'info' },
  READY: { label: 'جاهزة', tone: 'primary' },
  PUBLISHED: { label: 'منشورة', tone: 'success' },
};

export const REPORT_TYPE: Record<CampaignReportType, string> = {
  DAILY: 'يومي',
  WEEKLY: 'أسبوعي',
  MONTHLY: 'شهري',
  FINAL: 'ختامي',
  CUSTOM: 'مخصّص',
};

export const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

// ══════════ المؤشرات ══════════

/** ما يُحسب من المنشورات المعتمدة. و`null` تعني «لم تُرسله المنصة» لا صفراً */
export interface CampaignTotals {
  posts: number;
  originals: number;
  accounts: number;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  views: number | null;
  engagement: number | null;
  /** عدد المنشورات التي أعلنت مشاهداتها */
  viewsReported: number;
  lastUpdatedAt: string | null;
}

export const EMPTY_TOTALS: CampaignTotals = {
  posts: 0, originals: 0, accounts: 0, likes: null, comments: null, shares: null, saves: null,
  views: null, engagement: null, viewsReported: 0, lastUpdatedAt: null,
};

export const CAMPAIGN_METRICS = {
  POSTS: { label: 'المنشورات', unit: 'منشور', manual: false, formula: 'عدد المنشورات المعتمدة في الحملة، كلّ منشور مرّة واحدة.' },
  ORIGINALS: { label: 'المواد الأصلية', unit: 'مادة', manual: false, formula: 'عدد المواد المختلفة: المنشورات التي نصّها واحد، أو المنسوبة إلى مادة واحدة من خطة العمل، مادةٌ واحدة.' },
  ACCOUNTS: { label: 'الحسابات المشاركة', unit: 'حساب', manual: false, formula: 'عدد الحسابات التي لها منشور معتمد واحد على الأقل.' },
  VIEWS: { label: 'المشاهدات', unit: 'مشاهدة', manual: false, formula: 'مجموع المشاهدات التي أعلنتها المنصات. المنشور الذي لم تُعلن مشاهداته خارج المجموع، ولا يُحسب صفراً.' },
  ENGAGEMENT: { label: 'التفاعل', unit: 'تفاعل', manual: false, formula: 'الإعجابات + التعليقات + المشاركات + الحفظ.' },
  LIKES: { label: 'الإعجابات', unit: 'إعجاب', manual: false, formula: 'مجموع الإعجابات في آخر قراءة لكلّ منشور.' },
  COMMENTS: { label: 'التعليقات', unit: 'تعليق', manual: false, formula: 'مجموع أعداد التعليقات. لا يُستخرج نصّ أيّ تعليق.' },
  SHARES: { label: 'المشاركات', unit: 'مشاركة', manual: false, formula: 'مجموع المشاركات وإعادات النشر.' },
  AVG_ENGAGEMENT: { label: 'متوسط التفاعل للمنشور', unit: 'تفاعل', manual: false, formula: 'إجمالي التفاعل ÷ عدد المنشورات.' },
  REACH: { label: 'الوصول', unit: 'حساب', manual: true, formula: 'لا ترسله المنصات في البيانات المستخرجة، فيُدخل يدوياً بمصدره. ومجموعُ وصول المنشورات ليس جمهوراً فريداً: الشخص الواحد يُعدّ في كلّ منشورٍ رآه.' },
  CUSTOM: { label: 'مؤشر مخصّص', unit: '', manual: true, formula: 'قيمة يدخلها فريق الحملة بمصدرها.' },
} as const;

export type CampaignMetric = keyof typeof CAMPAIGN_METRICS;
export const CAMPAIGN_METRIC_KEYS = Object.keys(CAMPAIGN_METRICS) as CampaignMetric[];

export function metricValue(metric: CampaignMetric, totals: CampaignTotals): number | null {
  switch (metric) {
    case 'POSTS': return totals.posts;
    case 'ORIGINALS': return totals.originals;
    case 'ACCOUNTS': return totals.accounts;
    case 'VIEWS': return totals.views;
    case 'ENGAGEMENT': return totals.engagement;
    case 'LIKES': return totals.likes;
    case 'COMMENTS': return totals.comments;
    case 'SHARES': return totals.shares;
    case 'AVG_ENGAGEMENT':
      return totals.posts > 0 && totals.engagement !== null ? totals.engagement / totals.posts : null;
    case 'REACH':
    case 'CUSTOM':
      return null;
  }
}

export interface KpiInput {
  id: string;
  metric: CampaignMetric;
  label: string;
  unit: string | null;
  target: number;
  manualValue: number | null;
  manualSource: string | null;
  manualAt: string | null;
}

export interface KpiProgress extends KpiInput {
  value: number | null;
  /** النسبة المحقّقة — قد تتجاوز المئة. و`null` حين لا قيمة */
  percent: number | null;
  source: string;
  formula: string;
  updatedAt: string | null;
}

export function kpiProgress(kpi: KpiInput, totals: CampaignTotals): KpiProgress {
  const definition = CAMPAIGN_METRICS[kpi.metric];
  const value = definition.manual ? kpi.manualValue : metricValue(kpi.metric, totals);
  return {
    ...kpi,
    value,
    percent: value === null || kpi.target <= 0 ? null : (value / kpi.target) * 100,
    source: definition.manual
      ? (kpi.manualSource ? `إدخال يدوي — ${kpi.manualSource}` : 'إدخال يدوي — لم تُدخل قيمة بعد')
      : 'محسوب من المنشورات المعتمدة',
    formula: definition.formula,
    updatedAt: definition.manual ? kpi.manualAt : totals.lastUpdatedAt,
  };
}

/**
 * نسبة إنجاز الحملة: متوسط نسب المؤشرات التي لها قيمة، وكلٌّ منها حتى المئة.
 *
 * والسقف كي لا يُخفي مؤشرٌ بلغ ثلاثة أضعاف هدفه مؤشراً لم يبدأ. وبلا
 * مؤشرٍ له قيمة لا نسبة: «٠٪» تقول إخفاقاً لم يُقَس.
 */
export function overallProgress(kpis: { percent: number | null }[]): number | null {
  const values = kpis.flatMap((kpi) => (kpi.percent === null ? [] : [Math.min(100, kpi.percent)]));
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export const PROGRESS_FORMULA =
  'متوسط نسب المؤشرات المستهدفة التي لها قيمة، وكلّ مؤشر يُحسب حتى 100٪ على الأكثر.';

/** التغيّر بين قيمتين — ولا نسبة من صفرٍ ولا من مجهول */
export function changePercent(before: number | null, after: number | null): number | null {
  if (before === null || after === null || before <= 0) return null;
  return ((after - before) / before) * 100;
}

// ══════════ الفترات ══════════

export interface DayRange {
  from: string;
  to: string;
}

export const campaignDays = (campaign: { startDate: Date; endDate: Date }): DayRange => ({
  from: columnKey(campaign.startDate),
  to: columnKey(campaign.endDate),
});

/** حصر فترةٍ داخل أخرى — `null` حين لا تتقاطعان */
export function clampRange(range: DayRange, bounds: DayRange): DayRange | null {
  const from = range.from > bounds.from ? range.from : bounds.from;
  const to = range.to < bounds.to ? range.to : bounds.to;
  return from <= to ? { from, to } : null;
}

/**
 * فترة التقرير من نوعه ويومٍ فيها.
 *
 * اليومي يومه، والأسبوعي من الأحد إلى السبت، والشهري شهره كاملاً، والختامي
 * الحملةُ كلّها. وتُحصر كلّها داخل الحملة.
 */
export function reportPeriod(type: CampaignReportType, anchor: string, campaign: DayRange): DayRange | null {
  if (type === 'FINAL' || type === 'CUSTOM') return campaign;
  if (type === 'DAILY') return clampRange({ from: anchor, to: anchor }, campaign);
  if (type === 'WEEKLY') {
    const from = weekStart(anchor);
    return clampRange({ from, to: shiftDay(from, 6) }, campaign);
  }
  const from = `${anchor.slice(0, 7)}-01`;
  const next = shiftDay(from, 31).slice(0, 7);
  return clampRange({ from, to: shiftDay(`${next}-01`, -1) }, campaign);
}

/** الفترة السابقة بالطول نفسه — للمقارنة */
export function previousRange(range: DayRange): DayRange {
  const length = daysBetween(range.from, range.to);
  return { from: shiftDay(range.from, -length), to: shiftDay(range.from, -1) };
}

/** كم مضى من مدة الحملة */
export function campaignElapsed(range: DayRange, today: string = todayKey()): { percent: number; label: string } {
  const total = daysBetween(range.from, range.to);
  if (today < range.from) return { percent: 0, label: `تبدأ بعد ${daysBetween(today, range.from) - 1} يوماً` };
  if (today > range.to) return { percent: 100, label: 'انتهت مدتها' };
  const elapsed = daysBetween(range.from, today);
  return { percent: (elapsed / total) * 100, label: `اليوم ${elapsed} من ${total}` };
}

/** تأخّر عن موعده ولم يُنجز */
export function isOverdue(dueDate: string | null, done: boolean, today: string = todayKey()): boolean {
  return !done && dueDate !== null && dueDate < today;
}

export const toColumn = (key: string | null | undefined): Date | null => (key ? dayColumn(key) : null);
export const fromColumn = (value: Date | null | undefined): string | null => (value ? columnKey(value) : null);
