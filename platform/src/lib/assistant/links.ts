import 'server-only';
import { prisma } from '@/lib/db';
import { intersectScope, type AccountScope } from '@/lib/auth/account-scope';
import { normalizeForSearch } from '@/lib/analysis/text';
import { linkViewParams, type LinkCollection, type LinkView } from '@/lib/domain/link-collection';
import { MAX_ALTERNATIVES } from '@/lib/domain/search-terms';
import { dayKey } from '@/lib/domain/time-zone';
import { NEWEST_FIRST } from '@/lib/queries/post-order';
import { buildPostWhere } from '@/lib/queries/posts';
import { cleanAdditions, quoteIfNeeded } from '@/lib/search/expand';
import { postFiltersSchema } from '@/lib/validation/posts';

const MAX_REQUIRED = 3;
/** حدّ `q` في `postFiltersSchema` — وما زاد يُردّ به طلب البطاقة كلّه */
const MAX_QUERY = 300;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface CollectLinksArgs {
  terms?: string[];
  similar?: string[];
  mustInclude?: string[];
  from?: string;
  to?: string;
  groups?: string[];
  accountIds?: string[];
  platformCode?: string;
  sentiment?: string;
}

/**
 * ألفاظٌ صالحة لسطر البحث، بلا تكرار.
 *
 * ما يكتبه النموذج يُركَّب في سطرٍ له قواعد: `|` يفصل المرادفات و`-` يستبعد
 * والتنصيص يجمع. فلو تُركت في اللفظ لانقلب معناه.
 */
function cleanTerms(raw: unknown, limit: number): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of raw) {
    if (typeof value !== 'string') continue;
    const term = value.replace(/[|"«»]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^-+\s*/, '');
    const key = normalizeForSearch(term);
    if (term.length < 2 || term.length > 60 || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(term);
    if (out.length >= limit) break;
  }
  return out;
}

/** ما كُتب فعلاً: النموذج قد يملأ الحقل الذي لا يريده بنصٍّ فارغ */
const filled = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.filter((value): value is string => typeof value === 'string' && value.trim() !== '') : [];

/** «أيٌّ من هذه» مع «كلٌّ من تلك» */
const composeQuery = (any: string[], required: string[]): string =>
  [any.join('|'), ...required].filter(Boolean).map(quoteIfNeeded).join(' ');

/** كلمات اسم المجموعة بلا «ال» ولا «مجموعة» و«فئة»: «فئة الوزارات» هي «وزارات» */
const groupWords = (name: string): string[] =>
  normalizeForSearch(name)
    .split(' ')
    .map((word) => word.replace(/^و?ال(?=.{2})/, ''))
    .filter((word) => word && !['مجموعه', 'فءه'].includes(word));

/**
 * المجموعات التي يقصدها اسمٌ كتبه السائل.
 *
 * المطابق تماماً وحده إن وُجد، وإلا كلّ ما ورد فيه الاسم: «النخبة» تشمل النخبة
 * على المنصات كلّها، والبطاقة تعرض لكلٍّ منها شريحةً فيُفرَز ما لم يُقصد.
 */
function matchGroups<T extends { name: string }>(asked: string, groups: T[]): T[] {
  const words = groupWords(asked);
  if (words.length === 0) return [];
  const exact = groups.filter((group) => groupWords(group.name).join(' ') === words.join(' '));
  if (exact.length > 0) return exact;
  return groups.filter((group) => {
    const own = groupWords(group.name);
    return words.every((word) => own.includes(word));
  });
}

/**
 * جمع روابط كلّ ما يطابق — والقائمة تذهب إلى القارئ لا إلى النموذج.
 *
 * وبلا لفظٍ تُجمع روابط كلّ ما نُشر في الفترة: «روابط عمل الوزارات هذا الأسبوع»
 * سؤالٌ عن الحسابات والفترة لا عن موضوع.
 *
 * النموذج يأخذ الأعداد وعيّنةً ليكتب جملته، و`onLinks` يحمل وصف البحث إلى
 * البطاقة التي تعرض الكلّ.
 */
export async function collectLinks(
  scope: AccountScope,
  args: CollectLinksArgs,
  onLinks?: (collection: LinkCollection) => void,
) {
  const terms = cleanTerms(args.terms, MAX_ALTERNATIVES);
  const required = cleanTerms(args.mustInclude, MAX_REQUIRED);
  /*
   * لفظٌ كُتب ولم يصلح ليس كلفظٍ لم يُكتب.
   *
   * الثاني طلبُ كلّ المنشورات، والأوّل سؤالٌ عن موضوع — ولو عُومل مثله لرجع
   * الجدول كلّه جواباً عنه.
   */
  const topicLost = terms.length === 0 && filled(args.terms).length + filled(args.similar).length > 0;
  if (topicLost || (required.length === 0 && filled(args.mustInclude).length > 0)) {
    return { error: 'اللفظ في terms حرفان فأكثر. ولكلّ المنشورات بلا موضوع اترك terms وsimilar فارغتين.' };
  }
  // الحارس نفسه الذي في «التوسيع»: لفظٌ عامّ واحد يجعل «المشابه» نصفَ الجدول
  const similar = terms.length === 0 ? [] : cleanAdditions(cleanTerms(args.similar, MAX_ALTERNATIVES), [...terms, ...required]);

  while (similar.length > 0 && composeQuery([...terms, ...similar], required).length > MAX_QUERY) similar.pop();
  while (terms.length > 1 && composeQuery([...terms, ...similar], required).length > MAX_QUERY) terms.pop();

  let platform: { id: string; name: string } | undefined;
  if (args.platformCode) {
    const platforms = await prisma.platform.findMany({ select: { id: true, code: true, name: true } });
    platform = platforms.find((item) => item.code === args.platformCode);
    if (!platform) {
      return { error: `platformCode غير معروف. المتاح: ${platforms.map((p) => p.code).join('، ')}` };
    }
  }

  const from = DAY.test(args.from ?? '') ? args.from : undefined;
  const to = DAY.test(args.to ?? '') ? args.to : undefined;
  if ((args.from && !from) || (args.to && !to)) {
    return { error: 'التاريخ بصيغة YYYY-MM-DD.' };
  }
  if (from && to && from > to) return { error: 'from بعد to — اعكسهما.' };

  const askedIds = [...new Set(filled(args.accountIds))];
  const askedGroups = filled(args.groups);
  if (askedIds.length > 0 && askedGroups.length > 0) {
    return { error: 'groups أو accountIds لا الاثنان معاً — نادِ الأداة لكلٍّ منهما.' };
  }

  const allGroups =
    askedIds.length > 0
      ? []
      : await prisma.accountGroup.findMany({
          where: { status: 'ACTIVE' },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          select: { id: true, name: true },
        });
  const matched = askedGroups.map((name) => ({ name, found: matchGroups(name, allGroups) }));
  const missing = matched.filter((item) => item.found.length === 0).map((item) => item.name);
  if (missing.length > 0) {
    return {
      error: `لا مجموعة باسم «${missing.join('»، «')}». المجموعات: ${allGroups.map((group) => group.name).join('، ')}. ولكل الحسابات اترك groups فارغة.`,
    };
  }
  const groupIds = new Set(matched.flatMap((item) => item.found.map((group) => group.id)));
  const groups = allGroups.filter((group) => groupIds.has(group.id));

  const accounts =
    askedIds.length > 0
      ? await prisma.account.findMany({
          where: { id: { in: intersectScope(scope, askedIds) ?? [] } },
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
        })
      : [];
  // معرّفٌ واحد ساقط يُنقص «كل الروابط» بصمت
  if (accounts.length < askedIds.length) {
    return { error: 'في accountIds معرّفٌ غير معروف أو خارج نطاق القارئ. خذ المعرّفات من list_accounts، لا الأسماء.' };
  }

  const names = groups.length > 0 ? groups : accounts;
  const everyone = scope === null ? 'كل الحسابات' : 'كل الحسابات المتاحة لك';
  const covered = [
    names.length === 0
      ? everyone
      : names.slice(0, 4).map((item) => item.name).join('، ') + (names.length > 4 ? ` و${names.length - 4} غيرها` : ''),
    ...(platform ? [platform.name] : []),
  ].join(' · ');

  const filters: LinkCollection['filters'] = {
    range: from || to ? 'custom' : 'all',
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(accounts.length > 0 ? { accountId: accounts.map((account) => account.id) } : {}),
    ...(groups.length > 0 ? { groupId: groups.map((group) => group.id) } : {}),
    ...(platform ? { platformId: platform.id } : {}),
    ...(args.sentiment ? { sentiment: args.sentiment } : {}),
  };

  const wanted: Omit<LinkView, 'count'>[] = [
    { label: 'الكل', q: composeQuery([...terms, ...similar], required), kind: 'all' },
  ];
  if (terms.length + similar.length > 1) {
    if (terms.length > 1 && similar.length > 0) {
      wanted.push({ label: 'بلا المشابهات', q: composeQuery(terms, required), kind: 'asked' });
    }
    for (const term of terms) wanted.push({ label: term, q: composeQuery([term], required), kind: 'asked' });
    for (const term of similar) wanted.push({ label: term, q: composeQuery([term], required), kind: 'similar' });
  } else if (accounts.length === 0 && groups.length !== 1) {
    // بلا ألفاظٍ يُفرز بينها، الفرزُ بالمجموعة: روابطُ كلٍّ منها تُنسخ وحدها
    for (const group of groups.length > 0 ? groups : allGroups) {
      wanted.push({ label: group.name, q: wanted[0]!.q, groupId: group.id, kind: 'group' });
    }
  }

  const whereFor = (view: Omit<LinkView, 'count'>) =>
    buildPostWhere(postFiltersSchema.parse(linkViewParams({ filters }, { ...view, count: 0 })), scope);
  const all = whereFor(wanted[0]!);

  const [counts, withoutLink, latest] = await Promise.all([
    Promise.all(wanted.map((view) => prisma.post.count({ where: whereFor(view) }))),
    prisma.post.count({ where: { AND: [all, { OR: [{ url: null }, { url: '' }] }] } }),
    prisma.post.findMany({
      where: all,
      select: { text: true, publishedAt: true, account: { select: { name: true } } },
      orderBy: NEWEST_FIRST,
      take: 5,
    }),
  ]);

  const views = wanted.map((view, index) => ({ ...view, count: counts[index]! }));
  const total = views[0]!.count;
  // لفظٌ مشابه لم يُطابق شيئاً لا يُذكر؛ وما كتبه السائل يبقى ولو كان صفراً — فالصفر جوابه
  const useful = views.filter(
    (view) => view.count > 0 || view.kind === 'asked' || (view.kind === 'group' && groups.length > 0),
  );
  if (total > 0) onLinks?.({ filters, views: useful, accounts: covered });

  return {
    matched: total,
    postsWithoutLink: withoutLink,
    accounts: covered,
    period: filters.range === 'all' ? 'كل ما في القاعدة' : { from: from ?? null, to: to ?? null },
    askedTerms: terms.map((term) => ({
      term,
      posts: views.find((view) => view.kind === 'asked' && view.label === term)?.count ?? total,
    })),
    byGroup: useful.filter((view) => view.kind === 'group').map((view) => ({ group: view.label, posts: view.count })),
    similarTerms: useful.filter((view) => view.kind === 'similar').map((view) => ({ term: view.label, posts: view.count })),
    latest: latest.map((post) => ({
      account: post.account.name,
      date: post.publishedAt ? dayKey(post.publishedAt) : null,
      text: (post.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
    })),
    shownToUser:
      total > 0
        ? 'قائمة الروابط كاملةً ظهرت للمستخدم في بطاقة تحت جوابك، ومعها نسخ الكل. لا تكتب الروابط في الجواب.'
        : 'لا بطاقة: لم يُطابق شيء.',
  };
}
