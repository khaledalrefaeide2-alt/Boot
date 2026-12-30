import { PERMISSIONS, type Permission } from '@/lib/auth/rbac';
import type { NavIconName } from './nav-icons';

export interface NavItem {
  href: string;
  label: string;
  /** سطر واحد يظهر تحت الاسم في القائمة المنسدلة */
  hint?: string;
  /** اسم الأيقونة — نص وليس مكوّناً، لأن أقسام التنقل تعبر حدّ الخادم/العميل */
  icon: NavIconName;
  /** الصلاحية اللازمة لرؤية العنصر — بدونها يُخفى تماماً */
  permission?: Permission;
  /** مطابقة تامة للمسار بدل البادئة */
  exact?: boolean;
}

/**
 * قسم من أقسام التنقل — قائمة منسدلة في الشريط العلوي.
 *
 * والمثبَّت (`pinned`) تقف صفحاته في الشريط نفسه بلا قائمة: ما يُفتح عشرات
 * المرات في اليوم لا يستحق نقرتين. وهو قسم واحد قصير لا أكثر — شريط كله
 * روابط مباشرة لا يتّسع لثلاث عشرة صفحة، ولا يُقرأ منه شيء.
 */
export interface NavSection {
  title: string;
  pinned?: boolean;
  items: NavItem[];
}

/** تنقّل لوحة العرض — متاح لكل المستخدمين حسب صلاحياتهم */
export const VIEWER_NAV: NavSection[] = [
  {
    title: 'الرئيسية',
    pinned: true,
    items: [
      /*
       * «النظرة العامة» أُلغيت ودُمجت في «الإحصائيات».
       *
       * كانت الشاشتان تقرآن الاستعلامات نفسها وتعرضان أكثرها مرّتين —
       * المقاييس، ورسما الزمن، وتوزيع المنصة والموقف، وأبرز المنشورات.
       * فكان الموظّف يفتح الأولى ثم الثانية ليجد ما رآه للتوّ.
       *
       * والمسار `/` يبقى محوِّلاً إلى `/analytics` ولا يُحذف: الوسيط
       * يرسل إليه بعد تسجيل الدخول.
       */
      {
        href: '/analytics',
        label: 'الإحصائيات',
        icon: 'BarChart3',
        permission: PERMISSIONS.POSTS_VIEW,
      },
      { href: '/posts', label: 'المنشورات', icon: 'Newspaper', permission: PERMISSIONS.POSTS_VIEW },
      { href: '/campaigns', label: 'الحملات الإعلامية', icon: 'Megaphone', permission: PERMISSIONS.CAMPAIGNS_VIEW },
      { href: '/reports', label: 'التقارير', icon: 'FileSpreadsheet', permission: PERMISSIONS.REPORTS_VIEW },
    ],
  },
  {
    title: 'الرصد',
    items: [
      { href: '/stories', label: 'الأحداث', hint: 'كل خبر ومنشوراته في مكان واحد', icon: 'Layers', permission: PERMISSIONS.POSTS_VIEW },
      { href: '/entities', label: 'الكيانات', hint: 'الأشخاص والمؤسسات والأماكن المذكورة', icon: 'AtSign', permission: PERMISSIONS.POSTS_VIEW },
      { href: '/ops', label: 'غرفة العمليات', hint: 'رسوم بيانية لمؤشرات الرصد', icon: 'MonitorPlay', permission: PERMISSIONS.OPS_VIEW },
      { href: '/dashboards', label: 'اللوحات المحفوظة', hint: 'مجموعات الفلاتر التي حفظتها', icon: 'ListChecks', permission: PERMISSIONS.DASHBOARDS_SAVE },
      { href: '/notifications', label: 'التنبيهات', hint: 'الحالات التي تحتاج متابعة', icon: 'Bell' },
    ],
  },
  {
    title: 'المصادر',
    items: [
      { href: '/platforms', label: 'المنصات', hint: 'الحسابات مصنّفة حسب مجموعاتها', icon: 'Building2', permission: PERMISSIONS.PLATFORMS_VIEW },
      { href: '/accounts', label: 'الحسابات', hint: 'دليل الصفحات المرصودة', icon: 'UsersRound', permission: PERMISSIONS.ACCOUNTS_VIEW },
      { href: '/compare', label: 'مقارنة الحسابات', hint: 'أداء عدة حسابات في الفترة نفسها', icon: 'Gauge', permission: PERMISSIONS.ACCOUNTS_VIEW },
    ],
  },
  {
    title: 'المساعد',
    items: [
      { href: '/assistant', label: 'المساعد الذكي', hint: 'اسأل عن بيانات الرصد', icon: 'Sparkles', permission: PERMISSIONS.ASSISTANT_USE },
      /*
       * تعليمات المساعد تلي المساعد مباشرةً لا في شاشة الإعدادات.
       *
       * هي ملكُ صاحبها لا ضبطٌ للمنصة، ويعدّلها وهو في سياق المحادثة —
       * فموضعها بجوار ما تؤثّر فيه. وشاشة الإعدادات يحرسها إذنٌ آخر لا
       * يملكه أكثر من يستعمل المساعد.
       */
      { href: '/memories', label: 'تعليمات المساعد', hint: 'ما يلتزم به في إجاباته لك', icon: 'BookMarked', permission: PERMISSIONS.ASSISTANT_USE },
    ],
  },
];

/** تنقّل لوحة الإدارة */
export const ADMIN_NAV: NavSection[] = [
  {
    title: 'الإدارة',
    pinned: true,
    items: [
      { href: '/admin', label: 'لوحة تحكم الإدارة', icon: 'Gauge', permission: PERMISSIONS.ADMIN_ACCESS, exact: true },
      { href: '/admin/users', label: 'المستخدمون', icon: 'Users', permission: PERMISSIONS.USERS_VIEW },
    ],
  },
  {
    title: 'المصادر والاستخراج',
    items: [
      { href: '/admin/platforms', label: 'المنصات', hint: 'إعدادات السحب لكل منصة', icon: 'Building2', permission: PERMISSIONS.PLATFORMS_MANAGE },
      { href: '/admin/accounts', label: 'الحسابات', hint: 'إضافة الحسابات وضبط سحبها', icon: 'UsersRound', permission: PERMISSIONS.ACCOUNTS_MANAGE },
      { href: '/admin/extractions', label: 'عمليات الاستخراج', hint: 'سجل السحب وحالة كل عملية', icon: 'Activity', permission: PERMISSIONS.EXTRACTION_VIEW },
      { href: '/admin/review', label: 'مراجعة البيانات', hint: 'تصحيح التصنيف وإخفاء المنشورات', icon: 'ClipboardList', permission: PERMISSIONS.POSTS_REVIEW },
    ],
  },
  {
    title: 'التصنيف',
    items: [
      { href: '/admin/keywords', label: 'الكلمات المفتاحية', hint: 'كلمات البحث والتنبيه', icon: 'Tags', permission: PERMISSIONS.TAXONOMY_MANAGE },
      { href: '/admin/hashtags', label: 'الهاشتاغات', hint: 'المكتشفة في المنشورات', icon: 'Hash', permission: PERMISSIONS.TAXONOMY_MANAGE },
      { href: '/admin/topics', label: 'التصنيفات', hint: 'مواضيع المنشورات وقواعدها', icon: 'Shapes', permission: PERMISSIONS.TAXONOMY_MANAGE },
      { href: '/admin/search-topics', label: 'مواضيع البحث', hint: 'عبارات بحث محفوظة باسم', icon: 'SearchCheck', permission: PERMISSIONS.TAXONOMY_MANAGE },
      { href: '/admin/analysis', label: 'التحليل الذكي', hint: 'جولات التحليل وقواعد النموذج', icon: 'Brain', permission: PERMISSIONS.TAXONOMY_MANAGE },
    ],
  },
  {
    title: 'النظام',
    items: [
      { href: '/admin/templates', label: 'القوالب والتقارير', hint: 'قوالب جاهزة وسجل التصدير', icon: 'FileText', permission: PERMISSIONS.REPORTS_TEMPLATES },
      { href: '/admin/audit', label: 'السجلات والنشاطات', hint: 'من نفّذ كل عملية ومتى', icon: 'ScrollText', permission: PERMISSIONS.AUDIT_VIEW },
      { href: '/admin/settings', label: 'الإعدادات', hint: 'الإعدادات العامة للمنصة', icon: 'Cog', permission: PERMISSIONS.SETTINGS_MANAGE },
    ],
  },
];

/** تصفية أقسام التنقل حسب صلاحيات المستخدم */
export function filterNav(sections: NavSection[], permissions: Permission[]): NavSection[] {
  const owned = new Set(permissions);
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !item.permission || owned.has(item.permission)),
    }))
    .filter((section) => section.items.length > 0);
}

/** هل الصفحة المفتوحة هي هذا العنصر أو صفحة تحته؟ */
export function isActiveNav(pathname: string, item: Pick<NavItem, 'href' | 'exact'>): boolean {
  return pathname === item.href || (!item.exact && pathname.startsWith(`${item.href}/`));
}
