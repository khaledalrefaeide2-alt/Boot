import 'server-only';
import { prisma } from '@/lib/db';
import type { AccountScope } from '@/lib/auth/account-scope';
import { normalizeForSearch } from '@/lib/analysis/text';
import type { LinkCollection, LinkView } from '@/lib/domain/link-collection';
import { MAX_ALTERNATIVES } from '@/lib/domain/search-terms';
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

/** «أيٌّ من هذه» مع «كلٌّ من تلك» */
const composeQuery = (any: string[], required: string[]): string =>
  [any.join('|'), ...required].map(quoteIfNeeded).join(' ');

/**
 * جمع روابط كلّ ما يطابق — والقائمة تذهب إلى القارئ لا إلى النموذج.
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
  if (terms.length === 0) {
    return { error: 'اكتب في terms كلمةً أو هاشتاغاً واحداً على الأقلّ، بحرفين فأكثر.' };
  }
  const required = cleanTerms(args.mustInclude, MAX_REQUIRED);
  // الحارس نفسه الذي في «التوسيع»: لفظٌ عامّ واحد يجعل «المشابه» نصفَ الجدول
  const similar = cleanAdditions(cleanTerms(args.similar, MAX_ALTERNATIVES), [...terms, ...required]);

  while (similar.length > 0 && composeQuery([...terms, ...similar], required).length > MAX_QUERY) similar.pop();
  while (terms.length > 1 && composeQuery([...terms, ...similar], required).length > MAX_QUERY) terms.pop();

  let platformId: string | undefined;
  if (args.platformCode) {
    const platforms = await prisma.platform.findMany({ select: { id: true, code: true } });
    platformId = platforms.find((platform) => platform.code === args.platformCode)?.id;
    if (!platformId) {
      return { error: `platformCode غير معروف. المتاح: ${platforms.map((p) => p.code).join('، ')}` };
    }
  }

  const from = DAY.test(args.from ?? '') ? args.from : undefined;
  const to = DAY.test(args.to ?? '') ? args.to : undefined;
  if ((args.from && !from) || (args.to && !to)) {
    return { error: 'التاريخ بصيغة YYYY-MM-DD.' };
  }

  const filters: LinkCollection['filters'] = {
    range: from || to ? 'custom' : 'all',
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(args.accountIds?.length ? { accountId: args.accountIds } : {}),
    ...(platformId ? { platformId } : {}),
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
  }

  const whereFor = (q: string) => buildPostWhere(postFiltersSchema.parse({ ...filters, q }), scope);
  const all = whereFor(wanted[0]!.q);

  const [counts, withoutLink, latest] = await Promise.all([
    Promise.all(wanted.map((view) => prisma.post.count({ where: whereFor(view.q) }))),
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
  const useful = views.filter((view) => view.count > 0 || view.kind === 'asked');
  if (total > 0) onLinks?.({ filters, views: useful });

  return {
    matched: total,
    postsWithoutLink: withoutLink,
    period: filters.range === 'all' ? 'كل ما في القاعدة' : { from: from ?? null, to: to ?? null },
    askedTerms: terms.map((term) => ({
      term,
      posts: views.find((view) => view.kind === 'asked' && view.label === term)?.count ?? total,
    })),
    similarTerms: useful.filter((view) => view.kind === 'similar').map((view) => ({ term: view.label, posts: view.count })),
    latest: latest.map((post) => ({
      account: post.account.name,
      date: post.publishedAt?.toISOString().slice(0, 10) ?? null,
      text: (post.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
    })),
    shownToUser:
      total > 0
        ? 'قائمة الروابط كاملةً ظهرت للمستخدم في بطاقة تحت جوابك، ومعها نسخ الكل. لا تكتب الروابط في الجواب.'
        : 'لا بطاقة: لم يُطابق شيء.',
  };
}
