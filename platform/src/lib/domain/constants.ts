import type {
  AccountOwnership,
  AccountType,
  AccountVisibility,
  EntityStatus,
  EntityType,
  ExtractionStatus,
  ExtractionTrigger,
  NotificationSeverity,
  NotificationType,
  PostType,
  ReportFormat,
  ReportPeriod,
  ReportStatus,
  Sentiment,
  UserStatus,
} from '@/generated/prisma';

/** رموز المنصات المعتمدة في النسخة الأولى */
export const PLATFORM_CODES = ['facebook', 'x', 'instagram'] as const;
export type PlatformCode = (typeof PLATFORM_CODES)[number];

export const USER_STATUS_LABELS: Record<UserStatus, string> = {
  PENDING: 'بانتظار الموافقة',
  ACTIVE: 'مفعّل',
  DISABLED: 'معطّل',
};

/** الرسائل المعروضة للمستخدم عند منع الدخول */
export const AUTH_MESSAGES = {
  PENDING: 'حسابك بانتظار الموافقة',
  DISABLED: 'حسابك معطل',
  INVALID: 'البريد الإلكتروني أو كلمة المرور غير صحيحة',
  LOCKED: 'تم إيقاف المحاولات مؤقتاً بسبب تكرار الفشل، حاول بعد قليل',
} as const;

export const ENTITY_STATUS_LABELS: Record<EntityStatus, string> = {
  ACTIVE: 'نشط',
  INACTIVE: 'متوقف',
};

/** مدد السحب التلقائي المتاحة بالدقائق. والصفر خارجها: يعني «يدوي فقط» */
export const AUTO_INTERVALS = [
  { value: 30, label: 'كل 30 دقيقة' },
  { value: 60, label: 'كل ساعة' },
  { value: 180, label: 'كل 3 ساعات' },
  { value: 360, label: 'كل 6 ساعات' },
  { value: 720, label: 'كل 12 ساعة' },
  { value: 1440, label: 'يومياً' },
] as const;

/** «كل 6 ساعات» لا «كل 360 دقيقة» — والمدة غير المألوفة تُعرض بدقائقها */
export function extractionIntervalLabel(minutes: number): string {
  if (minutes <= 0) return 'يدوي فقط';
  return (
    AUTO_INTERVALS.find((interval) => interval.value === minutes)?.label ?? `كل ${minutes} دقيقة`
  );
}

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  PAGE: 'صفحة',
  PROFILE: 'حساب شخصي',
  GROUP: 'مجموعة',
  CHANNEL: 'قناة',
  OTHER: 'أخرى',
};

export const ACCOUNT_OWNERSHIP_LABELS: Record<AccountOwnership, string> = {
  OWNED: 'حساب نملكه',
  EXTERNAL: 'جهة أخرى',
};

export const ACCOUNT_VISIBILITY_LABELS: Record<AccountVisibility, string> = {
  PUBLIC: 'عام',
  PRIVATE: 'خاص',
};

export const EXTRACTION_STATUS_LABELS: Record<ExtractionStatus, string> = {
  PENDING: 'بانتظار التشغيل',
  RUNNING: 'قيد التشغيل',
  SUCCEEDED: 'ناجحة',
  FAILED: 'فاشلة',
  CANCELLED: 'ملغاة',
  NO_RESULTS: 'بلا نتائج',
};

/** لون كل حالة استخراج في الواجهة */
export const EXTRACTION_STATUS_TONE: Record<ExtractionStatus, 'neutral' | 'info' | 'success' | 'danger' | 'warning'> = {
  PENDING: 'neutral',
  RUNNING: 'info',
  SUCCEEDED: 'success',
  FAILED: 'danger',
  CANCELLED: 'neutral',
  NO_RESULTS: 'warning',
};

export const EXTRACTION_TRIGGER_LABELS: Record<ExtractionTrigger, string> = {
  MANUAL: 'يدوي',
  SCHEDULED: 'مجدول',
  WEBHOOK: 'Webhook',
};

export const POST_TYPE_LABELS: Record<PostType, string> = {
  TEXT: 'نص',
  IMAGE: 'صورة',
  VIDEO: 'فيديو',
  REEL: 'ريل',
  LINK: 'رابط',
  ALBUM: 'ألبوم',
  STORY: 'قصة',
  OTHER: 'أخرى',
};

/**
 * تسمية المؤشّر — مصدرٌ واحد لكلّ موضع يُعرض فيه.
 *
 * السياسة تُلزم بتسميةٍ بعينها وبتحفّظٍ يرافقها: المؤشّر يصف موقف المحتوى
 * تجاه الجهات والخدمات الحكومية، ولا يُعرض قياساً للرأي العام ولا للولاء
 * السياسي. وكان اسمه «المشاعر» — وهي تسمية تقول شيئاً آخر: أنّ ما يُقاس
 * انفعال الكاتب. ومنشورٌ هادئ النبرة ينتقد انقطاع المياه ليس «سلبيّ
 * المشاعر» بل سلبيّ الموقف، والفرق ليس في اللفظ.
 *
 * والصيغ ثلاث لأنّ المواضع ثلاثة: عنوانُ تقريرٍ يتّسع للاسم الكامل،
 * ورأسُ عمودٍ في جدول لا يتّسع، ومحورُ رسمٍ أضيق منهما.
 */
export const STANCE_METRIC = {
  /** الاسم الكامل — في التقارير وعناوين الأقسام */
  full: 'موقف المنشورات تجاه الدولة السورية الجديدة',
  /** المختصر — حيث لا يتّسع الكامل */
  short: 'الموقف من الدولة',
  /** الأقصر — رؤوس الجداول والفلاتر والمحاور */
  compact: 'الموقف',
  /** التحفّظ الذي يرافق كل عرض موسَّع */
  caveat:
    'السلبي: نقدُ الدولة السورية الجديدة أو مخالفةُ معايير ميتا وحقوق الإنسان. ونقدُ الجهات غير الحكومية ليس سلبياً. ولا يُقرأ قياساً للرأي العام ولا للولاء السياسي.',
} as const;

export const SENTIMENT_LABELS: Record<Sentiment, string> = {
  POSITIVE: 'إيجابي',
  NEUTRAL: 'محايد',
  NEGATIVE: 'سلبي',
  MIXED: 'مختلط',
  UNKNOWN: 'غير محسوم',
};

export const SENTIMENT_TONE: Record<Sentiment, 'success' | 'neutral' | 'danger' | 'warning'> = {
  POSITIVE: 'success',
  NEUTRAL: 'neutral',
  NEGATIVE: 'danger',
  MIXED: 'warning',
  UNKNOWN: 'neutral',
};

/*
 * أنواع الكيانات المستخرجة من نصّ المنشور.
 *
 * ★ «أخرى» ليست سلّةً للمهمل.
 *
 *   النموذج يضعها حين يجد اسم علم لا يدخل في الثلاثة — مشروعٌ أو قانونٌ
 *   أو مبادرة. وهي أنفع من إجباره على اختيار نوعٍ لا يناسب: كيانٌ صُنّف
 *   «مؤسسة» وهو قانون يفسد قائمة المؤسسات، و«أخرى» تقول الحقيقة.
 */
export const ENTITY_TYPE_LABELS: Record<EntityType, string> = {
  PERSON: 'شخص',
  ORGANIZATION: 'مؤسسة',
  PLACE: 'مكان',
  OTHER: 'أخرى',
};

export const ENTITY_TYPE_TONE: Record<EntityType, 'info' | 'success' | 'warning' | 'neutral'> = {
  PERSON: 'info',
  ORGANIZATION: 'success',
  PLACE: 'warning',
  OTHER: 'neutral',
};

export const NOTIFICATION_TYPE_LABELS: Record<NotificationType, string> = {
  EXTRACTION_FAILED: 'فشل عملية استخراج',
  EXTRACTION_SUCCEEDED: 'نجاح عملية استخراج',
  EXTRACTION_NO_RESULTS: 'عملية استخراج بلا نتائج',
  HIGH_ENGAGEMENT_POST: 'منشور مرتفع التفاعل',
  NEGATIVE_SENTIMENT_SPIKE: 'ارتفاع في المنشورات السلبية',
  KEYWORD_HIT: 'ظهور كلمة مفتاحية مهمة',
  USER_PENDING_APPROVAL: 'مستخدم بانتظار الموافقة',
  CAMPAIGN: 'حملة إعلامية',
  SYSTEM: 'إشعار نظام',
};

export const NOTIFICATION_SEVERITY_TONE: Record<NotificationSeverity, 'neutral' | 'success' | 'warning' | 'danger'> = {
  INFO: 'neutral',
  SUCCESS: 'success',
  WARNING: 'warning',
  ERROR: 'danger',
};

export const REPORT_FORMAT_LABELS: Record<ReportFormat, string> = {
  EXCEL: 'Excel',
  PDF: 'PDF',
};

export const REPORT_PERIOD_LABELS: Record<ReportPeriod, string> = {
  DAILY: 'يومي',
  WEEKLY: 'أسبوعي',
  MONTHLY: 'شهري',
  CUSTOM: 'مخصص',
};

export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  PENDING: 'بانتظار التنفيذ',
  RUNNING: 'قيد التنفيذ',
  SUCCEEDED: 'مكتمل',
  FAILED: 'فاشل',
};

/*
 * النطاقات الزمنية الجاهزة في الفلاتر.
 *
 * ما بعد التسعين يوماً أُضيف حين صار الأرشيف يمتدّ سنوات: بلا هذه الخيارات
 * كان كلُّ ما هو أقدم من ثلاثة أشهر لا يُرى إلا بنطاق مخصّص يُكتب بالتاريخ،
 * أو بـ«كل الفترات» دفعةً واحدة. وبينهما مسافةٌ هي أكثر ما يُسأل عنه:
 * «كيف كانت السنة الماضية».
 */
export const DATE_RANGES = [
  { value: 'today', label: 'اليوم', days: 1 },
  { value: '7d', label: 'آخر 7 أيام', days: 7 },
  { value: '30d', label: 'آخر 30 يوماً', days: 30 },
  { value: '90d', label: 'آخر 90 يوماً', days: 90 },
  { value: '180d', label: 'آخر 6 أشهر', days: 180 },
  { value: '1y', label: 'آخر سنة', days: 365 },
  { value: '2y', label: 'آخر سنتين', days: 730 },
  { value: '5y', label: 'آخر 5 سنوات', days: 1825 },
  { value: 'custom', label: 'مخصص', days: 0 },
] as const;

export type DateRangeValue = (typeof DATE_RANGES)[number]['value'];

/** اللغات الشائعة في المحتوى المرصود */
export const LANGUAGE_LABELS: Record<string, string> = {
  ar: 'العربية',
  en: 'الإنجليزية',
  fr: 'الفرنسية',
  tr: 'التركية',
  fa: 'الفارسية',
  und: 'غير محددة',
};

export function languageLabel(code: string | null | undefined): string {
  if (!code) return 'غير محددة';
  return LANGUAGE_LABELS[code] ?? code;
}

/*
 * ═══════════ التصنيف التفصيلي ═══════════
 *
 * تسمياتٌ عربية لما يكتبه محرّك التصنيف. وموضعها هنا لا في المكوّن:
 * البطاقة وصفحة المنشور وشاشة المراجعة تعرضها كلّها، ونسخُها ثلاث مرّات
 * يجعل الوسم الواحد يُسمّى باسمين في شاشتين.
 */

/** درجات الخطورة الستّ — والنبرة تتدرّج معها فلا يُقرأ الخطر هدوءاً */
export const SEVERITY_LEVELS: Record<
  number,
  { label: string; short: string; tone: 'neutral' | 'warning' | 'danger' }
> = {
  0: { label: 'لا مشكلة', short: '٠', tone: 'neutral' },
  1: { label: 'سلبي بسيط', short: '١', tone: 'neutral' },
  2: { label: 'يحتاج مراقبة', short: '٢', tone: 'warning' },
  3: { label: 'مقلق', short: '٣', tone: 'warning' },
  4: { label: 'شديد الخطورة', short: '٤', tone: 'danger' },
  5: { label: 'عاجل', short: '٥', tone: 'danger' },
};

/** الدرجة التي تبدأ عندها الخطورة بالظهور في البطاقة المصغّرة */
export const SEVERITY_VISIBLE_FROM = 2;

export type LabelTone = 'danger' | 'warning' | 'info' | 'neutral';

/**
 * وسوم المحتوى بالعربية ونبرتها.
 *
 * ★ والنبرة ليست زينة: هي ما يفرّق «نقد مشروع» عن «خطاب كراهية» في
 *   لمحة. ولو عُرضا بلونٍ واحد لصار المراجع يقرأ أربعة وعشرين وسماً
 *   متساويةً في الوزن، فيضيع الخطر بين الملاحظات.
 */
export const CONTENT_LABELS: Record<string, { label: string; tone: LabelTone }> = {
  CONSTRUCTIVE_CRITICISM: { label: 'نقد مشروع', tone: 'info' },
  DESTRUCTIVE_CRITICISM: { label: 'نقد هدّام', tone: 'warning' },

  UNVERIFIED_CLAIM: { label: 'ادّعاء غير موثّق', tone: 'warning' },
  SUSPECTED_RUMOR: { label: 'صياغة شائعة', tone: 'warning' },
  VERIFIED_MISINFORMATION: { label: 'تضليل مثبت', tone: 'danger' },
  MISLEADING_CONTEXT: { label: 'سياق مضلّل', tone: 'warning' },

  HATE_SPEECH: { label: 'خطاب كراهية', tone: 'danger' },
  SECTARIAN_INCITEMENT: { label: 'تحريض طائفي', tone: 'danger' },
  ETHNIC_INCITEMENT: { label: 'تحريض عرقي', tone: 'danger' },
  REGIONAL_INCITEMENT: { label: 'تحريض مناطقي', tone: 'danger' },
  RELIGIOUS_INCITEMENT: { label: 'تحريض ديني', tone: 'danger' },
  VIOLENCE_INCITEMENT: { label: 'تحريض على العنف', tone: 'danger' },
  COLLECTIVE_BLAME: { label: 'تعميم اللوم', tone: 'warning' },

  PERSONAL_ATTACK: { label: 'هجوم شخصي', tone: 'warning' },
  ABUSIVE_LANGUAGE: { label: 'ألفاظ مسيئة', tone: 'warning' },
  DEFAMATION_RISK: { label: 'خطر تشهير', tone: 'danger' },
  UNVERIFIED_ACCUSATION: { label: 'اتّهام بلا دليل', tone: 'danger' },
  HARASSMENT: { label: 'تحرّش أو ملاحقة', tone: 'danger' },
  THREAT: { label: 'تهديد', tone: 'danger' },

  FEARMONGERING: { label: 'تهويل', tone: 'warning' },
  POLARIZATION: { label: 'استقطاب', tone: 'warning' },
  SARCASM: { label: 'سخرية', tone: 'neutral' },
  SPAM: { label: 'محتوى مكرّر', tone: 'neutral' },
  COORDINATED_CONTENT_SUSPECTED: { label: 'اشتباه تنسيق', tone: 'warning' },

  // مخالفات معايير ميتا وحقوق الإنسان — تجعل المنشور سلبياً أيّاً كان المستهدف
  DANGEROUS_ORGANIZATIONS: { label: 'تمجيد منظمات إرهابية', tone: 'danger' },
  GRAPHIC_VIOLENCE: { label: 'عنف صادم', tone: 'danger' },
  PRIVACY_VIOLATION: { label: 'انتهاك الخصوصية', tone: 'danger' },
  SEXUAL_EXPLOITATION: { label: 'استغلال جنسي', tone: 'danger' },
  DISCRIMINATION: { label: 'دعوة إلى التمييز', tone: 'danger' },
};

/** ترتيب العرض: الأخطر أوّلاً، فما يُرى أوّلاً هو ما يُتصرَّف فيه */
const TONE_ORDER: Record<LabelTone, number> = { danger: 0, warning: 1, info: 2, neutral: 3 };

export function sortLabels(labels: string[]): string[] {
  return [...labels].sort(
    (a, b) =>
      TONE_ORDER[CONTENT_LABELS[a]?.tone ?? 'neutral'] -
      TONE_ORDER[CONTENT_LABELS[b]?.tone ?? 'neutral'],
  );
}

/**
 * حال الادّعاء.
 *
 * و«تضليل مثبت» لا يكتبها المحرّك من نفسه — يُنزلها إلى «صياغة شائعة»
 * ويُحيل. فوجودها هنا لِما يُقرّه مراجعٌ بعد تحقّق.
 */
export const RUMOR_STATUS: Record<string, { label: string; tone: LabelTone }> = {
  NONE: { label: 'لا ادّعاء', tone: 'neutral' },
  UNVERIFIED_CLAIM: { label: 'ادّعاء غير موثّق', tone: 'warning' },
  SUSPECTED_RUMOR: { label: 'صياغة شائعة', tone: 'warning' },
  VERIFIED_MISINFORMATION: { label: 'تضليل مثبت', tone: 'danger' },
};

/** إلى من يتّجه المنشور — عليه يقوم الحكم بالسلبية */
export const TARGET_SCOPE_LABELS: Record<string, string> = {
  NEW_STATE: 'الدولة السورية الجديدة',
  FORMER_REGIME: 'النظام السابق',
  NON_STATE: 'جهة غير حكومية',
  MIXED: 'الدولة وجهة غيرها',
  NONE: 'لا جهة مستهدفة',
};

/** لماذا صُنّف المنشور سلبياً */
export const NEGATIVE_BASIS_LABELS: Record<string, string> = {
  STATE_CRITICISM: 'نقد الدولة السورية الجديدة',
  POLICY_VIOLATION: 'مخالفة معايير ميتا وحقوق الإنسان',
  BOTH: 'نقد الدولة ومخالفة معايير ميتا وحقوق الإنسان',
};

/** موقف الكاتب ممّا ينقل — غير موقف المنشور من الجهات */
export const AUTHOR_STANCE: Record<string, string> = {
  SUPPORTIVE: 'يتبنّى ما ينقل',
  OPPOSED: 'ينكره أو يفنّده',
  NEUTRAL: 'لا موقف',
  QUESTIONING: 'يسأل عن صحّته',
  REPORTING: 'ينقله خبراً',
  UNCLEAR: 'غير واضح',
};
