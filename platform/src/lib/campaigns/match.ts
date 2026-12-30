import { createHash } from 'node:crypto';
import { buildSearchText, normalizeForSearch, searchNeedle } from '@/lib/analysis/text';

/**
 * مطابقة منشورٍ بقواعد الحملة — منطقٌ خالص.
 *
 * ★ داخل القاعدة «و»، وبين القواعد «أو».
 *
 *   كلّ خانة معبّأة في القاعدة شرطٌ لازم: كلّ «الكلمات اللازمة»، وواحدةٌ من
 *   «أيّ هذه الكلمات»، والوسم، وغيابُ المستبعَد. ومن أراد بديلاً أضاف قاعدة.
 *
 * ★ والتنويعات الإملائية تُوحَّد في المقارنة وحدها.
 *
 *   «الاعمار» و«الإعمار» و«إعماراً» كلمةٌ واحدة هنا، ونصّ المنشور لا يُمسّ:
 *   المطابقة على نسخةٍ مطبَّعة تُحسب وتُرمى.
 *
 * ★ واسم الحساب ليس من نصّ المنشور.
 *
 *   عمود `searchText` يحمل اسم الكاتب أيضاً، فحملةٌ عبارتها «وزارة الكهرباء»
 *   كانت لتبتلع كلّ ما تنشره الوزارة. فالعمود مصفاةٌ أولى، والحكم هنا على
 *   النصّ والوسوم وحدها.
 */

export interface MatchRule {
  id: string;
  name: string;
  allTerms: string[];
  anyTerms: string[];
  hashtags: string[];
  hashtagsAll: boolean;
  excludeTerms: string[];
  autoApprove: boolean;
}

export interface MatchablePost {
  text: string | null;
  hashtags: string[];
}

export interface RuleMatch {
  ruleId: string;
  reason: string;
  /** وسمٌ تامّ أو عبارةٌ من كلمتين فأكثر — ما لا يقع صدفةً */
  precise: boolean;
  autoApprove: boolean;
}

/** الوسم للمقارنة: تامٌّ لا مجذَّر، ومع توحيد الهمزات والتاء والشرطة السفلية */
export function hashtagKey(tag: string): string {
  return normalizeForSearch(tag).replace(/ /g, '');
}

export function isHashtagTerm(term: string): boolean {
  return term.trim().startsWith('#');
}

/** القاعدة بلا كلمة ولا وسم: كلّ منشورات حسابات الحملة في فترتها */
export function isAccountsOnly(rule: Pick<MatchRule, 'allTerms' | 'anyTerms' | 'hashtags'>): boolean {
  return rule.allTerms.length + rule.anyTerms.length + rule.hashtags.length === 0;
}

function prepare(post: MatchablePost) {
  return {
    text: buildSearchText({ text: post.text, hashtags: post.hashtags }),
    tags: new Set(post.hashtags.map(hashtagKey)),
  };
}

type Prepared = ReturnType<typeof prepare>;

/** الكلمة التي تبدأ بـ# وسمٌ تامّ أينما كُتبت، وما سواها كلمةٌ أو عبارة */
function contains(post: Prepared, term: string): boolean {
  if (isHashtagTerm(term)) return post.tags.has(hashtagKey(term));
  const needle = searchNeedle(term);
  return needle !== '' && post.text.includes(needle);
}

const isPhrase = (term: string) => !isHashtagTerm(term) && normalizeForSearch(term).split(' ').length >= 2;
const quote = (terms: string[]) => terms.map((term) => `«${term}»`).join(' و');

function matchRule(post: Prepared, rule: MatchRule): RuleMatch | null {
  if (rule.excludeTerms.some((term) => contains(post, term))) return null;
  if (!rule.allTerms.every((term) => contains(post, term))) return null;

  const any = rule.anyTerms.filter((term) => contains(post, term));
  if (rule.anyTerms.length > 0 && any.length === 0) return null;

  const tags = rule.hashtags.filter((tag) => post.tags.has(hashtagKey(tag)));
  if (rule.hashtags.length > 0 && (rule.hashtagsAll ? tags.length < rule.hashtags.length : tags.length === 0)) {
    return null;
  }

  const words = [...rule.allTerms, ...any];
  const parts = [
    ...(tags.length > 0 ? [`الوسم ${quote(tags.map((tag) => `#${tag.replace(/^#/, '')}`))}`] : []),
    ...(words.length > 0 ? [`الكلمات ${quote(words)}`] : []),
  ];
  return {
    ruleId: rule.id,
    reason: `قاعدة «${rule.name}»: ${parts.join(' + ') || 'منشور من حسابات الحملة في فترتها'}`.slice(0, 500),
    precise: tags.length > 0 || words.some((term) => isHashtagTerm(term) || isPhrase(term)),
    autoApprove: rule.autoApprove,
  };
}

/** أوّل قاعدةٍ تنطبق — وتتقدّم الدقيقة المعتمَدة تلقائياً إن وُجدت */
export function matchPost(post: MatchablePost, rules: MatchRule[]): RuleMatch | null {
  const prepared = prepare(post);
  const matches = rules.flatMap((rule) => matchRule(prepared, rule) ?? []);
  return matches.find((match) => match.precise && match.autoApprove) ?? matches[0] ?? null;
}

/**
 * ما يُطلب من القاعدة قبل الحكم: شروطٌ أوسع من القاعدة لا أضيق — كلّ مجموعةٍ
 * لازمة، ويكفي من كلٍّ واحدة.
 *
 * الوسم يُبحث عنه كلماتٍ وكلمةً ملتصقة: «#سوريا_الجديدة» في عمود البحث كلمتان.
 */
export function prefilter(rule: MatchRule): string[][] {
  const needles = (term: string): string[] =>
    [...new Set([searchNeedle(term), searchNeedle(hashtagKey(term))])].filter(Boolean);
  return [
    ...(rule.anyTerms.length > 0 ? [rule.anyTerms.flatMap(needles)] : []),
    ...(rule.hashtags.length > 0 ? [rule.hashtags.flatMap(needles)] : []),
    ...rule.allTerms.map(needles),
  ];
}

/**
 * بصمة النصّ — بها تُعدّ المواد الأصلية.
 *
 * مادةٌ واحدة نشرها عشرون حساباً عشرون منشوراً ومادةٌ أصلية واحدة. والرابط
 * يُسقط من النصّ لأن المنصات تُلحق بكلّ نسخةٍ رابطاً مختلفاً. والنصّ القصير
 * («صباح الخير») لا يدلّ على مادة، فيبقى منشوره وحده.
 */
export function contentKey(postId: string, text: string | null): string {
  const normalized = normalizeForSearch((text ?? '').replace(/https?:\/\/\S+/g, ' '));
  if (normalized.length < 20) return `post:${postId}`;
  return createHash('sha256').update(normalized).digest('hex').slice(0, 32);
}
