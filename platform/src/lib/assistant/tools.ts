import 'server-only';
import { Prisma } from '@/generated/prisma';
import { prisma } from '@/lib/db';
import { intersectScope, type AccountScope } from '@/lib/auth/account-scope';
import { entityKey } from '@/lib/analysis/entities';
import { rankEntities } from '@/lib/queries/entities';
import { rankStories } from '@/lib/queries/stories';
import { postSearchWhere } from '@/lib/queries/posts';
import { POST_DAY } from '@/lib/queries/post-day';
import type { LinkCollection } from '@/lib/domain/link-collection';
import { dayKey, dayTimeKey, endOfDay, startOfDay } from '@/lib/domain/time-zone';
import { collectLinks, type CollectLinksArgs } from './links';

/*
 * أدوات المساعد — استعلاماته الخاصة على القاعدة.
 *
 * قبلها كان يتلقّى ملخّصاً جاهزاً عن نافذة ثابتة يختارها المستخدم من
 * قائمة، فلا يستطيع أن يسأل شيئاً خارجه. «قارن حسابين في شهرين» و«أعطني
 * منشورات حساب بعينه عن الكهرباء» و«كيف تغيّر الحساب بين الربعين» —
 * كلّها أسئلةٌ صحيحة لا جواب لها في ملخّصٍ مُعدّ سلفاً.
 *
 * وبهذه الأدوات يسأل بنفسه: يحدّد المدى، ويرشّح، ويجمّع، ويقرأ النصّ
 * كاملاً حين يلزم. وهو الفرق بين من يقرأ تقريراً وبين من يجلس إلى
 * القاعدة.
 *
 * ★ وثلاثة قيود تحكم هذا الملف كلّه:
 *
 *   ١) قراءةٌ فقط. لا `create` ولا `update` ولا `delete` ولا `$executeRaw`
 *      في أيّ مسار هنا. النموذج يصف ويحلّل، ولا يتصرّف في البيانات.
 *
 *   ٢) النطاق يُفرَض في الخادم لا يُؤخَذ من النموذج. كلّ معرّف حساب يصل
 *      في معاملات الأداة يمرّ بـ`intersectScope` قبل أن يبلغ الاستعلام،
 *      فطلبُ حسابٍ خارج نطاق القارئ يُسقَط ولا يُنفَّذ. ولو اعتُمد على
 *      النموذج في ذلك لكان تسريباً ينتظر جملةً ذكيّة.
 *
 *   ٣) لكلّ أداة سقف صفوف. ردٌّ بعشرة آلاف صفّ يملأ نافذة النموذج فيسقط
 *      السياق كله — والسؤال يفشل لأن جوابه كان أكبر من أن يُقرأ.
 */

/** أقصى ما تُرجعه أداة واحدة */
const MAX_ROWS = 50;
const MAX_TEXT = 700;

export interface ToolContext {
  scope: AccountScope;
  /**
   * صاحب الجلسة — من الخادم لا من النموذج.
   *
   * تُستعمل لقراءة تعليماته المحفوظة وحدها. ولا تُقبل في معاملات أيّ
   * أداة: لو أخذها النموذج معاملاً لأمكن لجملةٍ مدسوسة في منشور أن تطلب
   * تعليمات مستخدمٍ آخر — تسريبٌ ينتظر صياغةً ذكيّة.
   */
  userId: string;
  /** بطاقة روابط تُعرض تحت الجواب — تذهب إلى الشاشة لا إلى النموذج */
  onLinks?: (collection: LinkCollection) => void;
}

/** نطاق زمني من نصّين بتوقيت المنصة — والافتراض آخر ثلاثين يوماً */
function range(from?: string, to?: string): { gte: Date; lte: Date } {
  const end = to ? endOfDay(to) : new Date();
  const start = from
    ? startOfDay(from)
    : new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);

  // تاريخٌ غير صالح يعيد Invalid Date، وتمريره إلى Prisma يرمي بخطأ غامض
  const safeEnd = Number.isNaN(end.getTime()) ? new Date() : end;
  const safeStart = Number.isNaN(start.getTime())
    ? new Date(safeEnd.getTime() - 30 * 24 * 60 * 60 * 1000)
    : start;

  return { gte: safeStart, lte: safeEnd };
}

/**
 * حصر معرّفات الحسابات على ما يملكه القارئ.
 *
 * `intersectScope` هي الحاجز نفسه الذي تستعمله شاشات المنصة، فلا يختلف
 * ما يراه المساعد عمّا يراه صاحبه في الجداول.
 */
function accountFilter(ctx: ToolContext, requested?: string[]): Prisma.PostWhereInput {
  const ids = intersectScope(ctx.scope, requested ?? []);
  return ids === null ? {} : { accountId: { in: ids } };
}

function baseWhere(
  ctx: ToolContext,
  args: { from?: string; to?: string; accountIds?: string[]; platformCode?: string },
): Prisma.PostWhereInput {
  return {
    isHidden: false,
    publishedAt: range(args.from, args.to),
    ...accountFilter(ctx, args.accountIds),
    ...(args.platformCode ? { platform: { code: args.platformCode } } : {}),
  };
}

// ══════════════════ الأدوات ══════════════════

async function listAccounts(ctx: ToolContext, args: { search?: string }) {
  const ids = intersectScope(ctx.scope, []);
  const rows = await prisma.account.findMany({
    where: {
      isActive: true,
      ...(ids === null ? {} : { id: { in: ids } }),
      ...(args.search ? { name: { contains: args.search, mode: 'insensitive' } } : {}),
    },
    select: {
      id: true,
      name: true,
      platform: { select: { name: true, code: true } },
      group: { select: { name: true } },
    },
    orderBy: { name: 'asc' },
    take: MAX_ROWS * 4,
  });

  return {
    count: rows.length,
    accounts: rows.map((row) => ({
      id: row.id,
      name: row.name,
      platform: row.platform.name,
      platformCode: row.platform.code,
      group: row.group?.name ?? null,
    })),
  };
}

async function getStats(
  ctx: ToolContext,
  args: {
    from?: string;
    to?: string;
    accountIds?: string[];
    platformCode?: string;
    groupBy?: 'day' | 'account' | 'platform' | 'sentiment' | 'total';
  },
) {
  const where = baseWhere(ctx, args);
  const groupBy = args.groupBy ?? 'total';

  const [total, engagement] = await Promise.all([
    prisma.post.count({ where }),
    prisma.post.aggregate({ where, _sum: { engagementTotal: true } }),
  ]);

  const summary = {
    posts: total,
    engagement: engagement._sum.engagementTotal ?? 0,
    from: dayKey(range(args.from, args.to).gte),
    to: dayKey(range(args.from, args.to).lte),
  };

  if (groupBy === 'total') return summary;

  if (groupBy === 'sentiment') {
    const rows = await prisma.post.groupBy({
      by: ['sentiment'],
      where,
      _count: { _all: true },
      _sum: { engagementTotal: true },
    });
    return {
      ...summary,
      bySentiment: rows.map((r) => ({
        sentiment: r.sentiment,
        posts: r._count._all,
        engagement: r._sum.engagementTotal ?? 0,
      })),
    };
  }

  if (groupBy === 'day') {
    const { gte, lte } = range(args.from, args.to);
    const ids = intersectScope(ctx.scope, args.accountIds ?? []);
    const scopeSql =
      ids === null
        ? Prisma.empty
        : ids.length === 0
          ? Prisma.sql`AND FALSE`
          : Prisma.sql`AND p."accountId" IN (${Prisma.join(ids)})`;
    const platformSql = args.platformCode
      ? Prisma.sql`AND pl."code" = ${args.platformCode}`
      : Prisma.empty;

    const rows = await prisma.$queryRaw<
      { day: string; posts: bigint; engagement: bigint | null; negative: bigint }[]
    >(Prisma.sql`
      SELECT ${POST_DAY} AS "day",
             COUNT(*) AS "posts",
             SUM(p."engagementTotal") AS "engagement",
             COUNT(*) FILTER (WHERE p."sentiment" = 'NEGATIVE') AS "negative"
      FROM "posts" p
      JOIN "platforms" pl ON pl."id" = p."platformId"
      WHERE p."isHidden" = FALSE
        AND p."publishedAt" >= ${gte}
        AND p."publishedAt" <= ${lte}
        ${scopeSql}
        ${platformSql}
      GROUP BY 1 ORDER BY 1 DESC LIMIT 180
    `);

    return {
      ...summary,
      byDay: rows.map((r) => ({
        day: r.day,
        posts: Number(r.posts),
        engagement: Number(r.engagement ?? 0),
        negative: Number(r.negative),
      })),
    };
  }

  const key = groupBy === 'account' ? 'accountId' : 'platformId';
  const rows = await prisma.post.groupBy({
    by: [key],
    where,
    _count: { _all: true },
    _sum: { engagementTotal: true },
  });

  const sorted = rows.sort((a, b) => b._count._all - a._count._all).slice(0, MAX_ROWS);
  const names =
    groupBy === 'account'
      ? new Map(
          (
            await prisma.account.findMany({
              where: { id: { in: sorted.map((r) => r.accountId) } },
              select: { id: true, name: true },
            })
          ).map((a) => [a.id, a.name]),
        )
      : new Map(
          (
            await prisma.platform.findMany({
              where: { id: { in: sorted.map((r) => r.platformId) } },
              select: { id: true, name: true },
            })
          ).map((p) => [p.id, p.name]),
        );

  return {
    ...summary,
    groups: sorted.map((r) => ({
      id: groupBy === 'account' ? r.accountId : r.platformId,
      name: names.get(groupBy === 'account' ? r.accountId : r.platformId) ?? '—',
      posts: r._count._all,
      engagement: r._sum.engagementTotal ?? 0,
    })),
  };
}

async function searchPosts(
  ctx: ToolContext,
  args: {
    query?: string;
    queryMode?: 'all' | 'any';
    from?: string;
    to?: string;
    accountIds?: string[];
    platformCode?: string;
    sentiment?: string;
    entityId?: string;
    storyId?: string;
    sortBy?: 'recent' | 'engagement';
    limit?: number;
  },
) {
  const where: Prisma.PostWhereInput = {
    ...baseWhere(ctx, args),
    ...(args.sentiment ? { sentiment: args.sentiment as never } : {}),
    // معرّف الكيان يأتي من top_entities — وهو أدقّ من البحث عن اسمه نصّاً
    ...(args.entityId ? { postEntities: { some: { entityId: args.entityId } } } : {}),
    // معرّف الحدث يأتي من top_stories — لقراءة ما قيل فيه كلّه
    ...(args.storyId ? { storyId: args.storyId } : {}),
    /*
     * البحث يمرّ بقارئ الحدود نفسه الذي تمرّ به شاشة المنشورات.
     *
     * فلا يختلف ما يجده المساعد عمّا يجده صاحبه بالسطر نفسه — والنموذج
     * يكتب «وزارة الكهرباء انقطاع» كما يكتبها الموظّف، ولو طُوبقت حرفياً
     * لأجاب بأن لا شيء، وهو موجود في مئتي منشور.
     */
    ...postSearchWhere(args.query, args.queryMode),
  };

  const take = Math.min(Math.max(1, args.limit ?? 15), MAX_ROWS);
  const rows = await prisma.post.findMany({
    where,
    select: {
      id: true,
      text: true,
      url: true,
      publishedAt: true,
      sentiment: true,
      engagementTotal: true,
      likes: true,
      comments: true,
      shares: true,
      account: { select: { name: true } },
      platform: { select: { name: true } },
      analysis: { select: { target: true, subject: true, rationale: true } },
    },
    orderBy:
      args.sortBy === 'engagement'
        ? [{ engagementTotal: 'desc' }]
        : [{ publishedAt: 'desc' }],
    take,
  });

  const total = await prisma.post.count({ where });

  return {
    matched: total,
    returned: rows.length,
    posts: rows.map((row) => ({
      id: row.id,
      account: row.account.name,
      platform: row.platform.name,
      date: row.publishedAt ? dayTimeKey(row.publishedAt) : null,
      stance: row.sentiment,
      engagement: row.engagementTotal,
      likes: row.likes,
      comments: row.comments,
      shares: row.shares,
      target: row.analysis?.target ?? null,
      subject: row.analysis?.subject ?? null,
      text: (row.text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT),
      url: row.url,
    })),
  };
}

async function getPost(ctx: ToolContext, args: { postId: string }) {
  const post = await prisma.post.findFirst({
    where: { id: args.postId, isHidden: false, ...accountFilter(ctx) },
    select: {
      id: true,
      text: true,
      url: true,
      publishedAt: true,
      sentiment: true,
      engagementTotal: true,
      likes: true,
      comments: true,
      shares: true,
      views: true,
      hashtags: true,
      detectedKeywords: true,
      account: { select: { name: true } },
      platform: { select: { name: true } },
      topic: { select: { name: true } },
      postEntities: {
        select: { mention: true, entity: { select: { id: true, name: true, type: true } } },
        take: 10,
      },
      analysis: {
        select: {
          target: true,
          subject: true,
          rationale: true,
          evidence: true,
          isMixed: true,
          isRelayedCriticism: true,
          confidence: true,
          riskFlags: true,
        },
      },
    },
  });

  // المنشور خارج النطاق يُعامَل كغير موجود، فلا يفرّق الردّ بين ممنوع ومفقود
  if (!post) return { found: false };

  const { postEntities, ...rest } = post;

  return {
    found: true,
    post: {
      ...rest,
      publishedAt: post.publishedAt ? dayTimeKey(post.publishedAt) : null,
      text: (post.text ?? '').slice(0, 4000),
      entities: postEntities.map((link) => ({
        id: link.entity.id,
        name: link.entity.name,
        type: link.entity.type,
        // الصورة التي ورد بها في هذا المنشور — قد تخالف الاسم المعروض
        mention: link.mention,
      })),
    },
  };
}

/**
 * أكثر الأشخاص والمؤسسات والأماكن ذكراً.
 *
 * ★ تجيب عمّا لا يجيب عنه البحث النصّي.
 *
 *   «من أكثر المسؤولين ذكراً هذا الشهر» لا جواب له في `search_posts`:
 *   البحث يحتاج اسماً يُبحث عنه، والسؤال هو عن الاسم نفسه. والكيانات
 *   مستخرَجة عند التحليل ومجموعة على مفتاح موحَّد، فالجواب عدٌّ جاهز.
 *
 *   وهي تغني عن حيلةٍ كان النموذج يلجأ إليها: جلبُ خمسين منشوراً وقراءةُ
 *   نصوصها ليستخرج منها الأسماء بنفسه — وهو عدٌّ على عيّنة يُقدَّم جواباً
 *   عن المجموع.
 */
async function topEntities(
  ctx: ToolContext,
  args: {
    from?: string;
    to?: string;
    accountIds?: string[];
    platformCode?: string;
    type?: 'PERSON' | 'ORGANIZATION' | 'PLACE' | 'OTHER';
    name?: string;
    sortBy?: 'mentions' | 'negative';
    limit?: number;
  },
) {
  const postWhere = baseWhere(ctx, args);
  const take = Math.min(Math.max(Number(args.limit) || 20, 1), MAX_ROWS);

  const { entities } = await rankEntities({
    postWhere,
    rankWhere:
      args.sortBy === 'negative'
        ? { AND: [postWhere, { sentiment: 'NEGATIVE' }] }
        : postWhere,
    entityWhere: {
      ...(args.type ? { type: args.type } : {}),
      ...(args.name ? { key: { contains: entityKey(args.name) } } : {}),
    },
    take,
  });

  return {
    count: entities.length,
    /*
     * التذييل يُقرأ في الجواب لا في هذا الملفّ.
     *
     * النموذج يميل إلى تقديم العدّ بوصفه «ذِكراً في الإعلام»، والعدّ هنا
     * عددُ منشورات الحسابات المرصودة في نطاق القارئ وحدها. فيُقال له ذلك
     * مع الأرقام ليقوله بدوره.
     */
    note: 'العدد من المنشورات المرصودة في نطاق القارئ والمدى المطلوب، لا من الإعلام كلّه. والكيانات مستخرَجة بالتحليل الذكي من نصّ المنشور.',
    entities: entities.map((entity) => ({
      id: entity.id,
      name: entity.name,
      type: entity.type,
      posts: entity.posts,
      negative: entity.negative,
      positive: entity.positive,
    })),
  };
}

/**
 * أبرز الأحداث — عناقيد المنشورات المتقاربة.
 *
 * ★ تُجيب عن «ماذا جرى» بدل أن تعدّ البطاقات.
 *
 *   سؤالُ «ما أبرز ما جرى هذا الأسبوع» كان يُجاب عنه بجلب أعلى عشرين
 *   منشوراً تفاعلاً — فتخرج القائمة وفيها الخبر نفسه سبع مرّات من سبعة
 *   حسابات، ويبدو أنّ سبعة أشياء جرت. والتجميع يقول: حدثٌ واحد، تناولته
 *   سبعة حسابات.
 */
async function topStories(
  ctx: ToolContext,
  args: {
    from?: string;
    to?: string;
    accountIds?: string[];
    platformCode?: string;
    sortBy?: 'posts' | 'engagement' | 'negative';
    limit?: number;
  },
) {
  const take = Math.min(Math.max(Number(args.limit) || 10, 1), 25);

  const { stories } = await rankStories({
    postWhere: baseWhere(ctx, args),
    sort: args.sortBy ?? 'posts',
    take,
  });

  return {
    count: stories.length,
    note: 'الحدث عنقودٌ من منشورين فأكثر متقاربَي النصّ داخل نافذة زمنية. والعنوان نصُّ أعلى منشوراته تفاعلاً ممّا يراه القارئ، لا عنوانٌ صاغه أحد.',
    stories: stories.map((story) => ({
      id: story.id,
      headline: story.headline.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT),
      headlinePostId: story.headlinePostId,
      posts: story.posts,
      accounts: story.accounts,
      engagement: story.engagement,
      negative: story.negative,
      positive: story.positive,
      from: story.firstPostAt ? dayKey(story.firstPostAt) : null,
      to: story.lastPostAt ? dayKey(story.lastPostAt) : null,
    })),
  };
}

async function compareAccounts(
  ctx: ToolContext,
  args: { accountIds: string[]; from?: string; to?: string },
) {
  const ids = intersectScope(ctx.scope, args.accountIds ?? []);
  if (ids !== null && ids.length === 0) {
    return { comparison: [], note: 'لا حسابات ضمن نطاقك بهذه المعرّفات' };
  }

  const where: Prisma.PostWhereInput = {
    isHidden: false,
    publishedAt: range(args.from, args.to),
    ...(ids === null ? {} : { accountId: { in: ids } }),
  };

  const [grouped, accounts] = await Promise.all([
    prisma.post.groupBy({
      by: ['accountId', 'sentiment'],
      where,
      _count: { _all: true },
      _sum: { engagementTotal: true },
    }),
    prisma.account.findMany({
      where: ids === null ? {} : { id: { in: ids } },
      select: { id: true, name: true, platform: { select: { name: true } } },
      take: MAX_ROWS,
    }),
  ]);

  return {
    from: dayKey(range(args.from, args.to).gte),
    to: dayKey(range(args.from, args.to).lte),
    comparison: accounts.map((account) => {
      const rows = grouped.filter((g) => g.accountId === account.id);
      const posts = rows.reduce((sum, r) => sum + r._count._all, 0);
      return {
        account: account.name,
        platform: account.platform.name,
        posts,
        engagement: rows.reduce((sum, r) => sum + (r._sum.engagementTotal ?? 0), 0),
        negative: rows.find((r) => r.sentiment === 'NEGATIVE')?._count._all ?? 0,
        positive: rows.find((r) => r.sentiment === 'POSITIVE')?._count._all ?? 0,
        neutral: rows.find((r) => r.sentiment === 'NEUTRAL')?._count._all ?? 0,
      };
    }),
  };
}

// ══════════════════ التعريفات المرسَلة إلى النموذج ══════════════════

const DATE_DESC = 'تاريخ بصيغة YYYY-MM-DD. اتركه فارغاً للافتراضي (آخر ٣٠ يوماً).';

/*
 * `strict: false` عن قصد.
 *
 * الوضع الصارم يُلزم بذكر كلّ حقل في كل نداء، فيضطرّ النموذج إلى تمرير
 * `null` لكلّ مرشّح لا يريده — ونداءٌ بعشرة حقول فارغة أكثر عرضةً للخطأ
 * من نداءٍ بحقلين. والمرشّحات هنا اختيارية بطبعها.
 */
export const ASSISTANT_TOOLS = [
  {
    type: 'function' as const,
    name: 'list_accounts',
    description:
      'قائمة الحسابات المرصودة المتاحة للقارئ، بأسمائها ومنصّاتها ومجموعاتها. استعملها أولاً لتحويل اسم حساب ذكره المستخدم إلى معرّف قبل استعمال الأدوات الأخرى.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        search: { type: 'string', description: 'جزء من اسم الحساب للترشيح' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_stats',
    description:
      'أرقام مجمّعة لأي مدى زمني: عدد المنشورات والتفاعل، مجمّعةً حسب اليوم أو الحساب أو المنصة أو الموقف. استعملها لكل سؤال عن أرقام أو اتجاهات أو مقارنة فترات.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        from: { type: 'string', description: DATE_DESC },
        to: { type: 'string', description: DATE_DESC },
        accountIds: { type: 'array', items: { type: 'string' } },
        platformCode: { type: 'string', description: 'facebook أو x أو instagram' },
        groupBy: { type: 'string', enum: ['day', 'account', 'platform', 'sentiment', 'total'] },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'search_posts',
    description:
      'بحث في نصوص المنشورات وهاشتاغاتها وكلماتها المكتشفة، مع ترشيح بالمدى والحساب والمنصة والموقف. استعملها لكل سؤال عن موضوع بعينه أو عن أبرز المنشورات.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: {
          type: 'string',
          description:
            'كلمة أو أكثر تُبحث في نصّ المنشور وهاشتاغاته وكلماته المكتشفة واسم حسابه. الكلمات المتعدّدة تُطابَق كلّها افتراضاً، و"عبارة" بين علامتَي تنصيص تُطابَق بمسافاتها، و-كلمة تُستبعد.',
        },
        queryMode: {
          type: 'string',
          enum: ['all', 'any'],
          description:
            'all يشترط كل الكلمات (الافتراض)، any يقبل أيّاً منها. استعمل any حين يسأل المستخدم عن موضوع له عدّة تسميات.',
        },
        from: { type: 'string', description: DATE_DESC },
        to: { type: 'string', description: DATE_DESC },
        accountIds: { type: 'array', items: { type: 'string' } },
        platformCode: { type: 'string' },
        sentiment: { type: 'string', enum: ['POSITIVE', 'NEGATIVE', 'NEUTRAL', 'UNKNOWN'] },
        entityId: {
          type: 'string',
          description: 'معرّف كيان من top_entities — يقصر النتائج على ما ذُكر فيه',
        },
        storyId: {
          type: 'string',
          description: 'معرّف حدث من top_stories — يقصر النتائج على منشوراته',
        },
        sortBy: { type: 'string', enum: ['recent', 'engagement'] },
        limit: { type: 'integer', description: 'حتى ٥٠' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'collect_links',
    description:
      'يجمع روابط كل المنشورات بلا سقف الخمسين ويعرضها للمستخدم في بطاقة تحت الجواب (نسخ الكل وExcel): في أي فترة، ولكل الحسابات أو لمجموعات (فئات) منها أو لحسابات بعينها، عن موضوع أو بلا موضوع. «روابط العمل» و«روابط ما نُشر» تعني كل المنشورات، فلا terms فيها. استعملها كلّما طلب روابط أو «كل» المنشورات، لا search_posts.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        terms: {
          type: 'array',
          items: { type: 'string' },
          description:
            'الموضوع إن ذكره المستخدم، بلفظه: كل كلمة أو عبارة أو هاشتاغ عنصراً، ويكفي أن يطابق المنشور واحداً منها. اتركها فارغة حين يطلب كل الروابط بلا موضوع. ولا تضع فيها اسم مجموعة ولا حساب ولا فترة.',
        },
        similar: {
          type: 'array',
          items: { type: 'string' },
          description:
            'حتى ٦ ألفاظ مشابهة يُرجَّح ورودها في منشور عن الموضوع نفسه: صيغة إملائية أخرى، أو مرادف، أو هاشتاغ شائع بلا شرطة سفلية. لا ألفاظ عامّة مثل «سوريا» أو «اليوم». اتركها فارغة إن طلب المستخدم اللفظ نفسه فقط. والهمزة والتاء المربوطة و«ال» والجمع مغطّاة أصلاً.',
        },
        mustInclude: {
          type: 'array',
          items: { type: 'string' },
          description: 'حتى ٣ ألفاظ يجب أن ترد كلّها أيضاً، كاسم مدينة حين يُطلب «الكهرباء في حلب».',
        },
        from: {
          type: 'string',
          description:
            'YYYY-MM-DD، أول يوم في الفترة. «أمس» و«هذا الأسبوع» وما شابه تُحسب من تاريخ اليوم المرفق. وبلا from وto يشمل كل ما في القاعدة.',
        },
        to: { type: 'string', description: 'YYYY-MM-DD، آخر يوم في الفترة داخلاً فيها' },
        groups: {
          type: 'array',
          items: { type: 'string' },
          description:
            'أسماء مجموعات (فئات) الحسابات كما ذكرها المستخدم، مثل «وزارات». لا تحتاج معرّفات. اتركها فارغة لكل الحسابات.',
        },
        accountIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'معرّفات من list_accounts حين يسمّي المستخدم حسابات بعينها',
        },
        platformCode: { type: 'string' },
        sentiment: { type: 'string', enum: ['POSITIVE', 'NEGATIVE', 'NEUTRAL', 'UNKNOWN'] },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_post',
    description: 'النصّ الكامل لمنشور واحد بمعرّفه، مع تحليله وتفاعله.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { postId: { type: 'string' } },
      required: ['postId'],
    },
  },
  {
    type: 'function' as const,
    name: 'top_entities',
    description:
      'أكثر الأشخاص والمؤسسات والأماكن ذكراً في المنشورات، مع عدد ما ذُكر فيه سلبياً وإيجابياً. استعملها لكل سؤال عن «من» — من أكثر المسؤولين ذكراً، أيّ الوزارات أكثر انتقاداً، أيّ المناطق أكثر وروداً — ولا تستخرج الأسماء بنفسك من نصوص المنشورات. ومعرّف الكيان الذي تُعيده يصلح لـsearch_posts.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        from: { type: 'string', description: DATE_DESC },
        to: { type: 'string', description: DATE_DESC },
        accountIds: { type: 'array', items: { type: 'string' } },
        platformCode: { type: 'string' },
        type: { type: 'string', enum: ['PERSON', 'ORGANIZATION', 'PLACE', 'OTHER'] },
        name: { type: 'string', description: 'جزء من اسم الكيان — يتجاوز فروق الهمزة والتشكيل' },
        sortBy: {
          type: 'string',
          enum: ['mentions', 'negative'],
          description: 'mentions الأكثر ذكراً، negative الأكثر ذكراً في منشورات سلبية',
        },
        limit: { type: 'integer', description: 'حتى ٥٠' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'top_stories',
    description:
      'أبرز الأحداث في مدى زمني: عناقيد المنشورات المتقاربة نصّاً، لكلٍّ منها عدد منشوراته وعدد الحسابات التي تناولته وتوزيع موقفه. استعملها لكل سؤال عن «ماذا جرى» أو «أبرز الأحداث» أو «ملخّص الأسبوع» — بدل جلب أعلى المنشورات تفاعلاً، فتلك تُعيد الخبر الواحد سبع مرّات. ومعرّف الحدث يصلح لـsearch_posts.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        from: { type: 'string', description: DATE_DESC },
        to: { type: 'string', description: DATE_DESC },
        accountIds: { type: 'array', items: { type: 'string' } },
        platformCode: { type: 'string' },
        sortBy: {
          type: 'string',
          enum: ['posts', 'engagement', 'negative'],
          description: 'posts الأكثر تناولاً، engagement الأعلى تفاعلاً، negative الأكثر نقداً',
        },
        limit: { type: 'integer', description: 'حتى ٢٥' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'compare_accounts',
    description:
      'مقارنة حسابين أو أكثر في المدى نفسه: عدد المنشورات والتفاعل وتوزيع الموقف لكلٍّ منها.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        accountIds: { type: 'array', items: { type: 'string' } },
        from: { type: 'string', description: DATE_DESC },
        to: { type: 'string', description: DATE_DESC },
      },
      required: ['accountIds'],
    },
  },
  {
    type: 'function' as const,
    name: 'search_memories',
    description:
      'التعليمات المحفوظة لصاحب الجلسة والتعليمات المؤسسية العامة. استعملها حين يسأل عن تعليماته المحفوظة أو عمّا يسري منها على جوابك. قراءة فقط — الحفظ والتعديل من شاشة التعليمات وحدها.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        search: { type: 'string', description: 'كلمة للترشيح في العنوان أو المتن' },
        limit: { type: 'integer', description: 'حتى ٥٠' },
      },
    },
  },
];

export type ToolName = (typeof ASSISTANT_TOOLS)[number]['name'];

/**
 * تنفيذ نداء أداة.
 *
 * لا يرمي أبداً: الخطأ يُعاد إلى النموذج نصّاً ليقرأه ويتصرّف — يصحّح
 * معاملاته أو يقول للمستخدم ما تعذّر. ورميُه هنا يُسقط المحادثة كلها
 * لأجل نداءٍ واحد أخطأ في تاريخ.
 */
/**
 * تعليمات صاحب الجلسة المحفوظة.
 *
 * قراءةٌ فقط كبقيّة الأدوات: النموذج يقرأ ما حُفظ ولا يكتب شيئاً. وحفظ
 * تعليمةٍ فعلٌ يقصده صاحبها من شاشتها — لا أثرٌ جانبيّ لجملةٍ في محادثة.
 *
 * وتُفيد في سؤالين: «ما التعليمات السارية عندي؟» و«لماذا أجبتَ هكذا؟».
 * فالحقن التلقائي يضع ما يخصّ السؤال وحده، وهذه تفتح الباقي عند الطلب.
 */
async function searchMemories(ctx: ToolContext, args: { search?: string; limit?: number }) {
  const search = typeof args.search === 'string' ? args.search.trim() : '';
  const take = Math.min(Math.max(Number(args.limit) || 20, 1), MAX_ROWS);

  /* النطاق شرطٌ ثابت من الجلسة، والبحث شرطٌ فوقه — لا بديلٌ عنه */
  const owned: Prisma.UserMemoryWhereInput = {
    OR: [{ userId: ctx.userId, scope: 'USER' }, { scope: 'GLOBAL' }],
  };
  const matching: Prisma.UserMemoryWhereInput | undefined = search
    ? {
        OR: [
          { title: { contains: search, mode: 'insensitive' } },
          { content: { contains: search, mode: 'insensitive' } },
        ],
      }
    : undefined;

  const rows = await prisma.userMemory.findMany({
    where: { status: 'ACTIVE', AND: matching ? [owned, matching] : [owned] },
    orderBy: [{ priority: 'desc' }, { updatedAt: 'desc' }],
    take,
    select: { id: true, title: true, content: true, kind: true, scope: true, priority: true },
  });

  return {
    count: rows.length,
    memories: rows.map((row) => ({
      ...row,
      content: row.content.length > MAX_TEXT ? `${row.content.slice(0, MAX_TEXT)}…` : row.content,
    })),
  };
}

export async function runTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<unknown> {
  try {
    switch (name) {
      case 'list_accounts':
        return await listAccounts(ctx, args as { search?: string });
      case 'get_stats':
        return await getStats(ctx, args as Parameters<typeof getStats>[1]);
      case 'search_posts':
        return await searchPosts(ctx, args as Parameters<typeof searchPosts>[1]);
      case 'collect_links':
        return await collectLinks(ctx.scope, args as CollectLinksArgs, ctx.onLinks);
      case 'get_post':
        return await getPost(ctx, args as { postId: string });
      case 'top_entities':
        return await topEntities(ctx, args as Parameters<typeof topEntities>[1]);
      case 'top_stories':
        return await topStories(ctx, args as Parameters<typeof topStories>[1]);
      case 'compare_accounts':
        return await compareAccounts(ctx, args as Parameters<typeof compareAccounts>[1]);
      case 'search_memories':
        return await searchMemories(ctx, args as { search?: string; limit?: number });
      default:
        return { error: `أداة غير معروفة: ${name}` };
    }
  } catch (error) {
    console.error(`[assistant-tools] فشلت الأداة ${name}:`, error);
    return {
      error: 'تعذّر تنفيذ هذا الاستعلام. راجع المعاملات أو جرّب مدى أضيق.',
    };
  }
}
