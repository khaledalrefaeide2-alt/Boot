import { z } from 'zod';
import { CONTENT_LABELS } from '@/lib/domain/constants';
import { paginationSchema, RANGE_VALUES } from './common';

/** فلاتر المنشورات — مشتركة بين العرض والتصدير والإحصاءات */
export const postFiltersSchema = z.object({
  q: z.string().trim().max(300).optional(),
  /**
   * نمط تعدّد الكلمات.
   *
   * `all` يضيّق و`any` يوسّع، و`all` هو الافتراض: من كتب كلمتين يريد
   * المنشور الذي فيه الاثنتان في الغالب — ولو كان الافتراض `any` لعاد
   * بنتائج أكثر ممّا أعادته كلمةٌ واحدة، وهو عكس ما يقصده من يضيف كلمة.
   *
   * واختياريّ لا `default`: عدّة مواضع في الخادم تبني فلاتر المنشورات
   * كائناً مباشراً لشاشةٍ لا بحث فيها أصلاً (صفحة حساب، صفحة منصة)، فحقلٌ
   * إلزاميّ كان سيُلزمها بذكر نمطٍ لا يعنيها. والافتراض يقع في
   * `postSearchWhere` — موضعٌ واحد لا اثنان.
   */
  qMode: z.enum(['all', 'any']).optional(),
  platformId: z.union([z.string(), z.array(z.string())]).optional(),
  accountId: z.union([z.string(), z.array(z.string())]).optional(),
  /** مجموعة الحسابات — تُطبَّق عبر الحساب لا عبر المنشور */
  groupId: z
    .union([z.string().trim().max(64), z.array(z.string().trim().max(64)).max(50)])
    .optional(),
  keywordId: z.string().trim().max(64).optional(),
  /** كيان مذكور في المنشور — شخص أو مؤسسة أو مكان */
  entityId: z.string().trim().max(64).optional(),
  /** الحدث الذي يقع فيه المنشور — عنقودٌ من المنشورات المتقاربة */
  storyId: z.string().trim().max(64).optional(),
  hashtag: z.string().trim().max(100).optional(),
  postType: z.enum(['TEXT', 'IMAGE', 'VIDEO', 'REEL', 'LINK', 'ALBUM', 'STORY', 'OTHER']).optional(),
  language: z.string().trim().max(10).optional(),
  topicId: z.string().trim().max(64).optional(),
  sentiment: z.enum(['POSITIVE', 'NEUTRAL', 'NEGATIVE', 'MIXED', 'UNKNOWN']).optional(),
  /**
   * وسمُ محتوى بعينه — «أرني كلّ ما وُسم خطاب كراهية».
   *
   * ولا يُقيَّد بقائمةٍ هنا: القائمة في المخطّط (`ContentLabel`)، وتكرارها
   * نصّاً في ثلاثة ملفّات يجعل وسماً جديداً يُقبل في شاشةٍ ويُردّ في
   * أخرى. والقيمة المجهولة تُرجع فراغاً لا خطأً — وهو الصواب لفلتر.
   */
  // قيمةٌ خارج القائمة كانت تبلغ القاعدة فيُردّ 500 ويُطبع الاستعلام كلّه في السجلّ
  label: z
    .string()
    .trim()
    .refine((value) => value in CONTENT_LABELS, 'وسم غير معروف')
    .optional(),
  /**
   * أدنى درجة خطورة — «أرني كلّ ما خطورته ٤ فأعلى».
   *
   * و«أدنى» لا «يساوي»: من يبحث عن الخطر يريد ما فوقه أيضاً. وفلترٌ
   * يساوي يُخفي درجة ٥ عمّن طلب ٤، وهو عكس ما يقصده.
   */
  minSeverity: z.coerce.number().int().min(1).max(5).optional(),
  /**
   * حال التصنيف — «أرني ما لم يُصنَّف بعد».
   *
   * فلترٌ تشغيليّ لا تحليليّ: هو كيف يرى صاحب المنصة المتراكم ينقص بعينه
   * بدل أن يصدّق عدّاداً في شاشة الإدارة. وبلا طريقةٍ لعرضه يصير السؤال
   * «هل المكنسة تعمل؟» سؤالاً لا جواب له في الواجهة.
   */
  analyzed: z.enum(['yes', 'no']).optional(),
  country: z.string().trim().max(80).optional(),
  range: z.enum(RANGE_VALUES).default('30d'),
  from: z.string().trim().max(40).optional(),
  to: z.string().trim().max(40).optional(),
  /*
   * ولا `includeHidden` هنا عمداً — انظر `listPostsSchema`.
   *
   * ★ كان هنا، فورثه أحد عشر مساراً، ومسارٌ واحد يفحص صلاحيته.
   *
   *   `/api/posts` وحده كان يردّه لمن لا يملك المراجعة. أمّا التصدير
   *   والإحصاءات والكيانات والأحداث فتمرّر الفلاتر كما جاءت: مستخدمٌ
   *   عادي يضيف `?includeHidden=true` إلى رابط التصدير فيخرج له ملفّ
   *   Excel بكلّ منشورٍ أخفاه المراجعون، بنصّه كاملاً.
   *
   *   والإصلاح نزعُه من المخطّط المشترك لا إضافةُ أحد عشر فحصاً: zod
   *   يُسقط ما لا يعرفه، فمسارٌ جديد يستعمل هذه الفلاتر آمنٌ من أوّل يوم.
   */
});

export const listPostsSchema = postFiltersSchema.extend(paginationSchema.shape).extend({
  /** للمراجعة وحدها — والمسار يردّه إلى false لمن لا يملك POSTS_REVIEW */
  includeHidden: z.enum(['true', 'false']).default('false'),
  sort: z
    .enum(['publishedAt', 'engagementTotal', 'likes', 'comments', 'shares', 'views'])
    .default('publishedAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

export const updatePostSchema = z.object({
  topicId: z.string().trim().max(64).nullable().optional(),
  sentiment: z.enum(['POSITIVE', 'NEUTRAL', 'NEGATIVE', 'MIXED', 'UNKNOWN']).optional(),
  /**
   * وسمُ محتوى بعينه — «أرني كلّ ما وُسم خطاب كراهية».
   *
   * ولا يُقيَّد بقائمةٍ هنا: القائمة في المخطّط (`ContentLabel`)، وتكرارها
   * نصّاً في ثلاثة ملفّات يجعل وسماً جديداً يُقبل في شاشةٍ ويُردّ في
   * أخرى. والقيمة المجهولة تُرجع فراغاً لا خطأً — وهو الصواب لفلتر.
   */
  label: z.string().trim().max(64).optional(),
  /**
   * أدنى درجة خطورة — «أرني كلّ ما خطورته ٤ فأعلى».
   *
   * و«أدنى» لا «يساوي»: من يبحث عن الخطر يريد ما فوقه أيضاً. وفلترٌ
   * يساوي يُخفي درجة ٥ عمّن طلب ٤، وهو عكس ما يقصده.
   */
  minSeverity: z.coerce.number().int().min(1).max(5).optional(),
  isHidden: z.boolean().optional(),
  reviewNote: z.string().trim().max(1000).nullable().optional(),
});

export type PostFilters = z.infer<typeof postFiltersSchema>;
export type ListPostsInput = z.infer<typeof listPostsSchema>;
