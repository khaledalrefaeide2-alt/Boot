/**
 * فحص البحث بعدّة كلمات.
 *
 * ★ خطأ القارئ لا يظهر خطأً — يظهر نتيجةً.
 *
 *   حدٌّ سقط بصمت يعني جدولاً أوسع ممّا طُلب، وعلامة تنصيص لم تُفهم تعني
 *   بحثاً عن كلمةٍ فيها علامة. وكلاهما يُقرأ على أنّه الجواب، لأنّ
 *   الموظّف لا يملك ما يقارن به. فتُفحص القراءة على سطورٍ حقيقية، ويُفحص
 *   في الشيفرة أنّ الشاشة تعرض ما فُهم وأنّ النفي نفيٌ صحيح.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSearchText, lightStem, searchNeedle } from '../src/lib/analysis/text';
import { highlightSegments, queryStems } from '../src/lib/domain/search-highlight';
import {
  buildExpandedQuery,
  cleanAdditions,
  expansionCacheKey,
} from '../src/lib/search/expand';
import {
  countTerms,
  describeGroup,
  hasMultipleTerms,
  MAX_ALTERNATIVES,
  MAX_SEARCH_GROUPS,
  MAX_SEARCH_TERMS,
  parseSearchTerms,
} from '../src/lib/domain/search-terms';

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), 'utf8');

/** قراءة الشيفرة بلا تعليقاتها — ملفّات هذا المشروع تشرح ما لا تفعله */
const readCode = (path: string) =>
  read(path)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

const checks: { name: string; ok: boolean; detail?: string }[] = [];
function check(name: string, ok: boolean, detail?: string) {
  checks.push({ name, ok, detail });
}

const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/*
 * مقارنةُ مجموعات — والحدّ المفرد مجموعةٌ من واحد.
 *
 * فالتوكيدات القديمة تُكتب كما كانت: `flat(['الداخلية'])` تقارن بنيةً
 * من مجموعةٍ واحدة بعنصر. ولولا ذلك لوجب إعادة كتابة أربعين توكيداً
 * لتغيّرٍ لا يمسّ معناها.
 */
const flat = (terms: string[]): string[][] => terms.map((term) => [term]);
const sameGroups = (a: string[][], b: string[][]) =>
  a.length === b.length && a.every((group, index) => same(group, b[index] ?? []));

// ══════════════ الكلمة الواحدة لا تتغيّر ══════════════

/*
 * أهمّ فحص في الملفّ.
 *
 * البحث بكلمةٍ واحدة أكثر ما يقع، وتغيير سلوكه ثمنٌ لا يقابله شيء: من
 * كان يجد نتائجه أمس يجب أن يجدها اليوم بلا أن يتعلّم قاعدةً جديدة.
 */
const one = parseSearchTerms('الداخلية');
check('الكلمة الواحدة حدٌّ واحد', sameGroups(one.include, flat(['الداخلية'])) && one.exclude.length === 0);
check('ولا يُعرض لها خيار نمط', !hasMultipleTerms(one));
check('والمسافات حولها تُقتصّ', sameGroups(parseSearchTerms('   الداخلية  ').include, flat(['الداخلية'])));
check('والفارغ لا شيء', parseSearchTerms('').include.length === 0);
check('والمعدوم لا شيء', parseSearchTerms(undefined).include.length === 0);
check('والمسافات وحدها لا شيء', parseSearchTerms('    ').include.length === 0);

// ══════════════ التعدّد ══════════════

const many = parseSearchTerms('وزارة الكهرباء انقطاع');
check('ثلاث كلمات ثلاثة حدود', sameGroups(many.include, flat(['وزارة', 'الكهرباء', 'انقطاع'])));
check('ويُعرض لها خيار النمط', hasMultipleTerms(many));

// ══════════════ العبارة ══════════════

/*
 * بلا عبارة لا تصحّ الميزة.
 *
 * «وزارة الكهرباء» تحت اشتراط كل الكلمات تُطابق منشوراً فيه «وزارة
 * الصحة» و«انقطاع الكهرباء» ولا ذكر فيه للوزارة المقصودة — وهو جوابٌ
 * خاطئ يبدو صحيحاً.
 */
check(
  'العبارة بين علامتَي التنصيص حدٌّ واحد',
  sameGroups(parseSearchTerms('"وزارة الكهرباء"').include, flat(['وزارة الكهرباء'])),
);
check(
  'والعلامتان العربيتان كذلك',
  sameGroups(parseSearchTerms('«وزارة الكهرباء»').include, flat(['وزارة الكهرباء'])),
  'لوحة المفاتيح العربية تُنتجهما، ورفضُهما يجعل الميزة لمن يكتب بالإنجليزية وحده',
);
check(
  'والعبارة تجتمع مع الكلمة',
  sameGroups(parseSearchTerms('"وزارة الكهرباء" انقطاع').include, flat(['وزارة الكهرباء', 'انقطاع'])),
);
check(
  'ومسافات العبارة تُوحَّد',
  sameGroups(parseSearchTerms('"وزارة   الكهرباء"').include, flat(['وزارة الكهرباء'])),
);
check(
  'والعلامة الشاردة تُزال ولا تُبحث',
  sameGroups(parseSearchTerms('"الداخلية').include, flat(['الداخلية'])),
  'بحثٌ عن «"الداخلية» لا يُطابق شيئاً أبداً، والموظّف يقرأ الصفر جواباً',
);

// ══════════════ الاستبعاد ══════════════

const minus = parseSearchTerms('الداخلية -العراقية');
check('الناقص يستبعد', sameGroups(minus.include, flat(['الداخلية'])) && same(minus.exclude, ['العراقية']));
check(
  'ويستبعد عبارة',
  same(parseSearchTerms('الداخلية -"وزارة الداخلية العراقية"').exclude, [
    'وزارة الداخلية العراقية',
  ]),
);
check(
  'والناقص داخل الكلمة ليس استبعاداً',
  sameGroups(parseSearchTerms('covid-19').include, flat(['covid-19'])),
  'الاستبعاد علامةٌ في أوّل الحدّ لا حرفٌ في وسطه',
);
check('والناقص وحده يُهمَل', parseSearchTerms('-').include.length === 0);

// ══════════════ الحدود المُسقَطة ══════════════

const short = parseSearchTerms('الداخلية و');
check('الحرف الواحد يُسقَط', sameGroups(short.include, flat(['الداخلية'])));
check(
  'ويُذكر في المُسقَط',
  same(short.dropped, ['و']),
  'ما يُسقَط بصمت يُقرأ على أنّه بُحث به، فتُقرأ نتيجةٌ أوسع على أنّها المطلوب',
);

const repeated = parseSearchTerms('الأسد الاسد');
check(
  'والمكرَّر بفارق الهمزة يُحفظ مرّة',
  sameGroups(repeated.include, flat(['الأسد'])) && same(repeated.dropped, ['الاسد']),
);
check(
  'والصورة الأولى تُحفظ كما كُتبت',
  repeated.include[0]?.[0] === 'الأسد',
  'التطبيع للمقارنة لا للبحث — والمطابقة في القاعدة على النصّ كما هو',
);

const long = parseSearchTerms(`الداخلية "${'ا'.repeat(80)}"`);
check('والأطول من الحدّ يُسقَط', sameGroups(long.include, flat(['الداخلية'])) && long.dropped.length === 1);

const overflow = parseSearchTerms(
  Array.from({ length: MAX_SEARCH_GROUPS + 4 }, (_, index) => `كلمة${index}`).join(' '),
);
check(
  `والمجموعات تتوقّف عند ${MAX_SEARCH_GROUPS}`,
  overflow.include.length === MAX_SEARCH_GROUPS,
  'كل مجموعة شرطٌ مستقلّ، وسطرٌ بلا حدّ يُثقل القاعدة بلا فائدة',
);

// ══════════════ المرادفات — مجموعةٌ واحدة بـ«أو» ══════════════

/*
 * ★ هذه هي الإضافة التي تجعل البحث يبلغ موضوعاً لا كلمة.
 *
 *   الموضوع عائلتان تجتمعان: («كهرباء» أو «تيار») مع («انقطاع» أو
 *   «تقنين»). و«كلّها» تطلب الأربع مجتمعةً فلا تجد شيئاً، و«أيّها» تقبل
 *   أيّةَ واحدة فتعيد كلّ ما فيه «تقنين» من أيّ سياق. وكلاهما جوابٌ
 *   خاطئ يبدو معقولاً.
 */
const synonyms = parseSearchTerms('كهرباء|تيار انقطاع|تقنين');
check(
  'الفاصل يصنع مجموعةَ مرادفات',
  sameGroups(synonyms.include, [
    ['كهرباء', 'تيار'],
    ['انقطاع', 'تقنين'],
  ]),
  'بلا مجموعات لا يُعبَّر عن موضوع: «كلّها» تطلب الأربع و«أيّها» تقبل أيّة واحدة',
);
check('وعددُ الحدود يُحسب مبسوطاً', countTerms(synonyms) === 4);
check(
  'والمجموعة تُعرض بـ«أو» لا بالفاصل',
  describeGroup(['كهرباء', 'تيار']) === 'كهرباء أو تيار',
  'من رأى `|` في شريحة يظنّه جزءاً من كلمته',
);
check(
  'والعبارة تكون مرادفاً',
  sameGroups(parseSearchTerms('"وزارة الكهرباء"|كهرباء').include, [
    ['وزارة الكهرباء', 'كهرباء'],
  ]),
);
check(
  'والاستبعاد يُسطَّح ولا يُجمَّع',
  same(parseSearchTerms('كهرباء -مزحة|نكتة').exclude, ['مزحة', 'نكتة']),
  'من استبعد اثنين يريد إخراج كليهما لا إخراج من جمعهما',
);
check(
  'والمرادف الفارغ لا يصنع مجموعةً فارغة',
  sameGroups(parseSearchTerms('كهرباء||تيار').include, [['كهرباء', 'تيار']]),
);
check(
  'والفاصل وحده لا شيء',
  parseSearchTerms('|').include.length === 0,
);
check(
  'والمكرَّر بين المجموعات يُسقَط مرّةً واحدة',
  sameGroups(parseSearchTerms('كهرباء|تيار كهرباء|تقنين').include, [
    ['كهرباء', 'تيار'],
    ['تقنين'],
  ]),
  'لا يُبنى شرطٌ على حدٍّ تحقّق في مجموعةٍ قبله',
);

const wideGroup = parseSearchTerms(
  Array.from({ length: MAX_ALTERNATIVES + 3 }, (_, index) => `مرادف${index}`).join('|'),
);
check(
  `والمرادفات تتوقّف عند ${MAX_ALTERNATIVES}`,
  (wideGroup.include[0] ?? []).length === MAX_ALTERNATIVES,
);

const flood = parseSearchTerms(
  Array.from({ length: MAX_SEARCH_GROUPS }, (_, group) =>
    Array.from({ length: MAX_ALTERNATIVES }, (_, alt) => `ك${group}ر${alt}`).join('|'),
  ).join(' '),
);
check(
  `والسطر كلّه لا يتجاوز ${MAX_SEARCH_TERMS} حدّاً`,
  countTerms(flood) === MAX_SEARCH_TERMS,
  'ثماني مجموعاتٍ بعشرة مرادفات تعني ثمانين شرط LIKE في استعلامٍ واحد',
);

// ══════════════ الدقّة: الكلمة لا جزؤها ══════════════

/*
 * ★ المطابقة كانت `contains` على النصّ المطبَّع — أي أيّ موضعٍ في أيّ كلمة.
 *
 *   وقياسٌ على عشر حالاتٍ حقيقية أعطى أربع مطابقاتٍ خاطئة. وفي منصّة
 *   رصد يعني ذلك أنّ البحث عن «نار» يُرجع كلّ منشورٍ فيه «دينار» —
 *   فيُقرأ العدد ارتفاعاً في موضوعٍ لم يُذكر.
 *
 *   والجدول أدناه هو القياس نفسه، محفوظاً: ستّ مطابقاتٍ يجب أن تبقى،
 *   وأربعٌ يجب أن تزول.
 */
const matchesPost = (text: string, term: string) =>
  buildSearchText({ text }).includes(searchNeedle(term));

const PRECISION: [string, string, boolean, string][] = [
  ['المعلم في المدرسة', 'علم', false, 'جزءُ كلمةٍ أخرى'],
  ['سعر الدينار اليوم', 'نار', false, 'جزءُ كلمةٍ أخرى'],
  ['مستشفى الأطفال', 'شفى', false, 'جزءُ كلمةٍ أخرى'],
  ['حالة الطوارئ', 'الة', false, 'جزءُ كلمةٍ أخرى'],
  ['اجتماع الوزارة', 'وزارة', true, 'الكلمة بأل التعريف'],
  ['قرار الوزارة الجديد', 'الوزارة', true, 'الحدّ بأل والنصّ بأل'],
  ['بالوزارة اجتماع', 'وزارة', true, 'الكلمة بحرف جرّ وأل'],
  ['والكهرباء مقطوعة', 'كهرباء', true, 'الكلمة بواو وأل'],
  ['منشورات كثيرة', 'منشور', true, 'جمعٌ سالم'],
  ['أعلنت الوزارة تقنيناً جديداً', 'تقنين', true, 'منصوبٌ بتنوين'],
];

let precisionWrong = 0;
for (const [text, term, expected, why] of PRECISION) {
  const got = matchesPost(text, term);
  if (got !== expected) precisionWrong += 1;
  check(
    `${expected ? 'يجد' : 'لا يجد'} «${term}» في «${text}» — ${why}`,
    got === expected,
  );
}
check(
  'ولا خطأ واحد في جدول الدقّة',
  precisionWrong === 0,
  'كان أربعةً من عشرة قبل التجذير',
);

/*
 * ★ والمجذّر ثابت: `stem(stem(x)) = stem(x)`.
 *
 *   وهذا شرطُ صحّةٍ لا ضبط. فالنصّ يُجذَّر مرّةً عند الاستيراد، والحدّ
 *   يُجذَّر عند البحث — فإن لم يستقرّ الاثنان عند النقطة نفسها لم
 *   يلتقيا أبداً. وقد وقع فعلاً: «تقنيناً» وقفت عند «تقنين» والحدّ
 *   «تقنين» مضى إلى «تقن».
 */
for (const word of [
  'تقنينا',
  'الوزارات',
  'بالمنشورات',
  'والمسءولين',
  'قرارا',
  'عمليه',
  'اللاذقيه',
  'كهرباء',
  'حاله',
  'بيت',
]) {
  check(
    `والتجذير ثابت على «${word}»`,
    lightStem(lightStem(word)) === lightStem(word),
    'مجذّرٌ غير ثابت يجعل النصّ والحدّ يستقرّان في موضعين مختلفين فلا يلتقيان',
  );
}

/*
 * وحدُّ الطول يمنع المجذّر من أن يأكل الكلمة.
 *
 * «والد» لو جُرّدت «وال» لصارت «د»، و«بالغ» لصارت «غ». وهما كلمتان
 * لا أداتان — وحدُّ الثلاثة يردّهما.
 */
for (const word of ['والد', 'بالغ', 'الف', 'الان', 'بيت', 'لها']) {
  check(`ولا يُقصّ «${word}» — أقصر من الحدّ`, lightStem(word) === word);
}

check(
  'والعمود محاطٌ بمسافتين — وهما ما يجعل المطابقة على الكلمة',
  buildSearchText({ text: 'كهرباء' }).startsWith(' ') &&
    buildSearchText({ text: 'كهرباء' }).endsWith(' '),
  "بلا إحاطة تصير `LIKE '%نار%'` فتُطابق «دينار»",
);
check(
  'والحدّ محاطٌ كذلك',
  searchNeedle('نار') === ' نار ',
);
check(
  'والنصّ الفارغ لا يُنتج عموداً بمسافة',
  buildSearchText({ text: '' }) === '',
  'عمودٌ قيمتُه مسافة يُطابق كلّ حدٍّ محاطٍ بمسافتين؟ لا — ولكنّه ضجيجٌ في الفهرس',
);
check(
  'وحدٌّ لا يبقى منه شيء لا يُطابق كلّ شيء',
  /if \(!needle\) return \[\{ id: \{ in: \[\] \} \}\]/.test(
    readCode('src/lib/queries/posts.ts'),
  ),
  "`contains: ''` تُطابق كلّ صفّ — فحدٌّ فارغ يوسّع بدل أن يضيّق",
);

// ══════════════ توسيع البحث إلى الموضوع ══════════════

/*
 * البحث عن «كهرباء» يُرجع ما فيه الكلمة وحدها؛ ومنشورٌ يقول «انقطاع
 * التيار منذ ساعتين» من صميم الموضوع ولا يحويها. والتوسيع يضيف ما
 * يلازم اللفظ — والمضاف يُكتب في الحقل ليُرى ويُعدَّل، لا يُطبَّق خفيةً.
 */

check(
  'التوسيع يبني سطراً بقواعد الشاشة نفسها',
  buildExpandedQuery(parseSearchTerms('كهرباء'), [['تيار', 'تقنين']]) === 'كهرباء|تيار|تقنين',
  'ناتجٌ بصيغةٍ ثانية يعني قارئين للسطر الواحد — وما يُعرض غير ما يُبحث',
);
check(
  'ويوسّع كلّ شرطٍ على حدة',
  buildExpandedQuery(parseSearchTerms('كهرباء حلب'), [['تيار'], ['حلبية']]) ===
    'كهرباء|تيار حلب|حلبية',
  'جمعُها في شرطٍ واحد يحوّل «كهرباء في حلب» إلى «كهرباء أو حلب»',
);
check(
  'والعبارة تعود بعلامتيها',
  buildExpandedQuery(parseSearchTerms('«وزارة الكهرباء»'), [['تقنين']]) ===
    '«وزارة الكهرباء»|تقنين',
  'بلا علامتين تُقرأ كلمتين فيتّسع الشرط بلا أن يُقال',
);
check(
  'والمستبعد يبقى مستبعداً ولا يُوسَّع',
  buildExpandedQuery(parseSearchTerms('كهرباء -مزحة'), [['تيار']]) === 'كهرباء|تيار -مزحة',
  'توسيعُ المستبعد يوسّع ما طُلب إخراجه',
);
check(
  'والسطر بلا توسيع يعود كما هو',
  buildExpandedQuery(parseSearchTerms('كهرباء'), [[]]) === 'كهرباء',
);

/*
 * ★ والتنقية هي حارسة الميزة.
 *
 *   كلمةٌ عامّة واحدة تُبطل الشرط كلّه: «الناس» تُطابق نصف الجدول،
 *   فيصير البحث عن موضوعٍ بعينه بحثاً عن كلّ شيء — ويبدو أنّ التوسيع
 *   «وجد الكثير» وهو لم يجد شيئاً.
 */
check(
  'واللفظ العامّ يُرفض مهما اقترحه النموذج',
  cleanAdditions(['تقنين', 'الناس', 'اليوم', 'سوريا', 'مولدة'], ['كهرباء']).join(',') ===
    'تقنين,مولدة',
  'واحدةٌ منها تُطابق نصف الجدول فتُبطل الشرط',
);
check(
  'والقصير يُرفض',
  cleanAdditions(['في', 'ما', 'تقنين'], []).join(',') === 'تقنين',
  'الحرفان يُطابقان كلّ شيء فلا يُصفّيان شيئاً',
);
check(
  'والمكرَّر — ولو بفارق الهمزة — يُسقَط',
  cleanAdditions(['كهربا', 'الكهرباء', 'تقنين'], ['الكهرباء']).join(',') === 'كهربا,تقنين',
  'شرطٌ مكرَّر لا يُضيّق ويكلّف مسحَ فهرسٍ ثانياً',
);
check(
  'وما ليس نصّاً يُتجاهل ولا يُسقط التوسيع',
  cleanAdditions([null, 42, 'تقنين', {}], []).join(',') === 'تقنين',
);
check('ولا شيء من غير المصفوفة', cleanAdditions('تقنين', []).length === 0);
check(
  'والعدد محدود',
  cleanAdditions(
    Array.from({ length: 20 }, (_, index) => `لفظ${index}`),
    [],
  ).length <= MAX_ALTERNATIVES,
  'عشرون لفظاً في شرطٍ واحد تعني عشرين مسحَ فهرسٍ لكلّ بحث',
);

/*
 * ومفتاح النسخة المحفوظة مطبَّع: «الكهرباء» و«الكهربا» سؤالٌ واحد،
 * وحفظُ نسختين له يدفع ثمن النموذج مرّتين لجوابٍ واحد.
 */
check(
  'ومفتاح الذاكرة مطبَّع لا خام',
  expansionCacheKey('الكهرباءُ') === expansionCacheKey('الكهرباء'),
);
check('ويختلف باختلاف السؤال', expansionCacheKey('كهرباء') !== expansionCacheKey('مياه'));
check(
  'وباختلاف القسمة وإن اتّحدت الكلمات',
  new Set(['كهرباء مياه', 'كهرباء|مياه', '"كهرباء مياه"', 'كهرباء -مياه'].map(expansionCacheKey)).size === 4,
  'الإضافات محفوظةٌ مجموعةً مجموعة، فمفتاحٌ واحد لقسمتين يُلصق إضافات هذه بتلك',
);

// ── المسار والشاشة ──

const expandRoute = readCode('src/app/api/posts/expand/route.ts');
check('مسار التوسيع محروس بصلاحية الاطلاع', /POSTS_VIEW/.test(expandRoute));
check('ويتحقّق من رمز الحماية', /requireCsrf\(\)/.test(expandRoute));
check(
  'وله حدٌّ بالساعة',
  /rateLimit\(/.test(expandRoute) && /RATE_LIMITS\.ASSISTANT/.test(expandRoute),
  'كلّ توسيعٍ استدعاءٌ مدفوع، وبلا حدٍّ يصير زرّاً يُضغط في حلقة',
);
check(
  'وبلا مفتاح يُعيد السطر كما ورد لا خطأً',
  /isAssistantConfigured\(\)[\s\S]{0,160}source: 'none'/.test(expandRoute),
  'التوسيع تحسينٌ لا شرط — وتعطيلُ البحث لغياب مفتاح يُسقط الشاشة كلّها',
);

const expandLib = readCode('src/lib/search/expand.ts');
check(
  'والتوسيع لا يرمي أبداً',
  /catch \{\s*return empty;/.test(expandLib),
  'انقطاعٌ عند المزوّد يجب أن يُرجع الموظّف إلى كلماته لا إلى شاشةٍ لا تبحث',
);
check(
  'والنسخة المحفوظة تُقرأ قبل النموذج',
  /const cached = await readCache\(key\);[\s\S]{0,200}const additions = await askModel/.test(
    expandLib,
  ),
  'تكرارُ السؤال نفسه يجب أن يكون مجّانياً',
);

const barCode = readCode('src/components/filters/filter-bar.tsx');
check(
  'والشاشة تكتب الناتج في الحقل لا تُطبّقه خفيةً',
  /setSearchInput\(result\.query\)/.test(barCode),
  'نتيجةٌ لا يُعرف سببها لا تُبنى عليها تقارير',
);
check(
  'وتقول إن تعذّر التوسيع',
  /تعذّر التوسيع/.test(read('src/components/filters/filter-bar.tsx')),
  'الصمت يجعل الموظّف يظنّ أنّ التوسيع جرى وأنّ هذا كلّ ما في القاعدة',
);
check(
  'والنمط يصير «كلّها» بعد التوسيع',
  /apply\('all', result\.query\)/.test(barCode),
  '«أيّها» يُسطّح المجموعات فيُبطل الشروط: «كهرباء في حلب» تصير «كهرباء أو حلب»',
);

// ══════════════ بناء الشرط ══════════════

const queries = readCode('src/lib/queries/posts.ts');

check(
  'السطر لا يُطابَق كتلةً واحدة',
  !/const term = filters\.q\.trim\(\)/.test(queries),
  'من كتب «وزارة الكهرباء انقطاع» لا يجد شيئاً، لأنّ لا منشور فيه هذه الحروف متتالية',
);
check(
  'واشتراط الكلّ اجتماعُ شروط — واحدٌ لكلّ مجموعة',
  /where\.AND = parsed\.include\.map\(groupCondition\)/.test(queries) &&
    /OR: group\.flatMap\(searchFields\)/.test(queries),
  'المجموعة شرطٌ واحد يتحقّق بأيّ مرادفٍ فيها',
);
check(
  'وقبول أيٍّ منها يُسطّح المجموعات',
  /where\.OR = parsed\.include\.flat\(\)\.flatMap\(searchFields\)/.test(queries),
  'الفرق بين مجموعةٍ ومجموعة يسقط حين يكفي أيٌّ منها — وتركُها مجموعاتٍ يبني شرطاً لا معنى له',
);
check(
  'والاستبعاد نفيٌ لاجتماعها لا اجتماعُ نفيَيْها',
  /where\.NOT = \{ OR: parsed\.exclude\.flatMap\(searchFields\) \}/.test(queries),
  'NOT بمصفوفة في Prisma تعني «ليس (أ و ب) معاً»، فتمرّ منشورات فيها أحدهما',
);
/*
 * ★ وهذا التوكيد كان يمرّ بعد أن فقد معناه.
 *
 *   كان يبحث عن `authorName` و`hashtags` و`detectedKeywords` في ملفّ
 *   الاستعلامات. وبعد أن جُمعت الأربعة في `searchText` لم يبقَ لها ذكرٌ
 *   في `searchFields` — ومع ذلك بقي يمرّ، لأنّ أسماءها ترد في الملفّ
 *   لأسبابٍ أخرى (فلتر الهاشتاغ، وقائمة الحقول المعروضة). فتوكيدٌ يقرأ
 *   اسماً في ملفّ لا يفحص شيئاً.
 *
 *   والمقصود أنّ الحدّ يُطابَق في مواضعه الأربعة — وموضعُها اليوم
 *   `buildSearchText`، فيُفحص هناك.
 */
const textLib = readCode('src/lib/analysis/text.ts');
check(
  'والمواضع الأربعة مجموعةٌ في نصّ البحث',
  /post\.text \?\? ''/.test(textLib) &&
    /post\.authorName \?\? ''/.test(textLib) &&
    /post\.hashtags \?\? \[\]/.test(textLib) &&
    /post\.detectedKeywords \?\? \[\]/.test(textLib),
  'الموظّف لا يعرف أين وردت كلمته، وسؤاله «أين تبحث؟» نقلٌ للعمل إليه',
);
/*
 * ★ واسم الحساب خرج من البحث النصّي — بقياسٍ لا بتبسيط.
 *
 *   هو في جدولٍ آخر، فشرطُه يُجبر المخطِّط على مسح جدول المنشورات كلّه:
 *   بوّابةُ `OR` بين عمودٍ مفهرس وجدولٍ آخر لا تُبنى بخريطة بتّات.
 *   والقياس على خمسين ألف منشور — عدُّ نتائج بحثٍ بمرادفين — كان ٣٥١٦
 *   صفحة و٣٦ مللي ثانية بالفرع، و١١٤ صفحة و٠٫٧ مللي ثانية بدونه.
 *
 *   وخروجُه لا يكون صامتاً: الشاشة تقترح فلتر الحساب على من كتب اسماً
 *   يطابق حساباً، فلا يُترك أمام نتيجةٍ فارغة لا يفهم سببها.
 */
check(
  'واسم الحساب لا يُجرّ في الاستعلام النصّي',
  !/account: \{ name: \{ contains: term/.test(queries),
  'شرطٌ على جدولٍ آخر داخل OR يُبطل فهرس الثلاثيّات ويُحيل كلّ بحثٍ إلى مسحٍ كامل',
);
check(
  'والمطابقة مطبَّعةٌ مجذَّرةٌ على مثلها',
  /searchText: \{ contains: needle \}/.test(queries) &&
    /const needle = searchNeedle\(term\)/.test(queries),
  'الطرفان يُطبَّعان ويُجذَّران بالدالّة نفسها — وإلا لم يلتقيا',
);

// ══════════════ الواجهة ══════════════

const bar = readCode('src/components/filters/filter-bar.tsx');

check(
  'الشاشة تقرأ السطر بالقارئ نفسه',
  /parseSearchTerms\(searchInput\)/.test(bar),
  'قارئان يعنيان أن يُعرض غير ما يُبحث — وهو أسوأ من ألّا يُعرض شيء',
);
check('وتعرض ما فُهم قبل الضغط', /parsed\.include\.map/.test(bar));
check(
  'والشاشة تقترح فلتر الحساب بدلاً عنه',
  /accountHint/.test(bar) && /accountId: accountHint\.id/.test(bar),
  'الإخراج الصامت يترك من كتب اسم حسابٍ أمام نتيجةٍ لا يفهم سببها',
);

check(
  'وتعرض المُسقَط كذلك',
  /parsed\.dropped\.length > 0/.test(bar),
  'الصمت عمّا أُسقط يجعل النتيجة الأوسع تُقرأ على أنّها المطلوبة',
);
check(
  'وخيار النمط لا يظهر على كلمةٍ واحدة',
  /parsed\.include\.length > 1 &&/.test(bar),
  'خيارٌ بلا أثر يشغل العين ويُعلّم الموظّف أن يتجاهل ما في الشريط',
);
check(
  'والنمط يُثبّت الكلمات معه',
  /function apply\(mode[\s\S]{0,240}?q: text\.trim\(\), qMode: mode/.test(bar),
  'تبديل النمط وحده يطبّقه على كلماتٍ قديمة، فتتغيّر النتيجة بما لا يفسّره ما في الحقل',
);
check(
  'والنمط لا يُعدّ فلتراً بذاته',
  !/if \(filters\.qMode\)[\s\S]{0,40}?count \+= 1/.test(bar),
);

// ══════════════ المساعد ══════════════

const tools = readCode('src/lib/assistant/tools.ts');
check(
  'المساعد يبحث بالقارئ نفسه',
  /postSearchWhere\(args\.query, args\.queryMode\)/.test(tools),
  'لو اختلف بحثه عن بحث صاحبه لأجاب بأن لا شيء عمّا يراه صاحبه في الجدول',
);

// ══════════════ إبراز موضع المطابقة ══════════════

/*
 * ★ هذا القسم يفحص ما يراه القارئ، لا ما تُرجعه القاعدة.
 *
 *   فبطاقةٌ مطابِقةٌ لا أثر فيها للكلمة تُقرأ على أنّها خطأ في البحث —
 *   والبحث سليم. والمبرَزُ يجب أن يكون المطابَقَ نفسه: بالجذر الذي
 *   تطابق به القاعدة، لا بالمقارنة الحرفية.
 */

const HAY =
  'بدأ المجلس جلسته صباح اليوم وتحدث الأعضاء في شؤون كثيرة لا يتصل منها بالموضوع شيء ثم أعلن المتحدث أن الوزارة ستبدأ خطة تقنين جديدة في المحافظات الشرقية الأسبوع المقبل بعد موافقة اللجنة المالية على التمويل';

const marks = (text: string, query: string) =>
  highlightSegments(text, parseSearchTerms(query))
    .segments.filter((segment) => segment.match)
    .map((segment) => segment.text);

const shown = (text: string, query: string) =>
  highlightSegments(text, parseSearchTerms(query))
    .segments.map((segment) => segment.text)
    .join('');

/*
 * أهمّ فحص في القسم: الإبراز والقاعدة يتكلّمان بجذرٍ واحد.
 *
 * فلو جذّر الإبراز بشيفرةٍ خاصّة لانفصل عن القاعدة بعد أوّل تعديل في
 * المجذّر: تُطابق القاعدة ولا يُبرز شيء، فيُظنّ العيب في المطابقة.
 */
check(
  'الإبراز يجذّر بجذر القاعدة نفسه',
  [...queryStems(parseSearchTerms('الوزارة'))].join(' ') === searchNeedle('الوزارة').trim(),
  `جذر الإبراز «${[...queryStems(parseSearchTerms('الوزارة'))].join(' ')}» وجذر القاعدة «${searchNeedle('الوزارة').trim()}»`,
);
check(
  'ويقرأ المجذّر من مكتبة القاعدة لا من نسخةٍ عنده',
  /import \{[^}]*lightStem[^}]*\} from '@\/lib\/analysis\/text'/.test(
    read('src/lib/domain/search-highlight.ts'),
  ) && !/PREFIXES|slice\(prefix\.length\)/.test(readCode('src/lib/domain/search-highlight.ts')),
  'نسخةٌ ثانية من المجذّر تنفصل عن الأولى بعد أوّل تعديل، فيختلف المبرَز عن المطابَق',
);

check('والعبارة تُبسط إلى كلماتها للإبراز', same([...queryStems(parseSearchTerms('"خطة تقنين"'))], ['خطه', 'تقن']));
check('ولا جذور بلا بحث', queryStems(parseSearchTerms('')).size === 0);

/*
 * حدُّ «وزارة» يُبرز «الوزارة» — وهي المطابقة التي جرت فعلاً.
 */
check('يُبرز صيغة النصّ لا صيغة الحدّ', same(marks(HAY, 'وزارة'), ['الوزارة']));
check('ويُبرز الجمع كما تطابقه القاعدة', same(marks('أعلنت الوزارات خطتها', 'وزارة'), ['الوزارات']));
check(
  'ويُبرز كلمتي العبارة معاً',
  same(marks(HAY, '"خطة تقنين"'), ['خطة', 'تقنين']),
  'كلمةٌ ملوّنةٌ وأخرى بلا لون في عبارةٍ واحدة تُقرأ على أنّ نصفها لم يُطابق',
);
check(
  'ولا يُبرز ما لا تطابقه القاعدة',
  marks('قرار كهربائي قديم', 'كهرباء').length === 0 && !searchNeedle('كهرباء').includes('كهربائي'),
  'إبرازٌ على جزء الكلمة يَعِد بمطابقةٍ لم تجرِ',
);
check(
  'وعلامة الترقيم لا تمنع الإبراز',
  same(marks('قرار الكهرباء، وما بعده', 'كهرباء'), ['الكهرباء']),
);
check(
  'ولا الهاشتاغ المركّب',
  same(marks('بيان #وزارة_الكهرباء.', '"وزارة الكهرباء"'), ['وزارة', 'الكهرباء']),
);

/*
 * المقتطف حول المطابقة لا من أوّل النصّ — وهذا سبب وجود الملفّ.
 */
const FAR = `${'كلمةٌ عابرة '.repeat(30)}الوزارة ${'وكلامٌ بعدها '.repeat(30)}`;
const far = highlightSegments(FAR, parseSearchTerms('وزارة'));
check(
  'المقتطف يُفتح على موضع المطابقة لا على أوّل النصّ',
  far.segments.some((segment) => segment.match) && FAR.indexOf('الوزارة') > 220,
  'أوّلُ مئتي حرفٍ من منشورٍ طويل لا أثر فيه لما بُحث عنه، فتُفتح البطاقة بطاقةً بطاقة',
);
check('وما قبل النافذة مُعلَمٌ بالحذف', far.clippedStart && far.clippedEnd);

/*
 * والطرفان مستقلّان: نافذةٌ تبدأ من الوسط وتنتهي بنهاية النصّ لها نقطةُ
 * حذفٍ قبلها وليس بعدها — ونقطةٌ بعد تمام النصّ تقول إنّ بعده بقيّة.
 */
const mid = highlightSegments(HAY, parseSearchTerms('"خطة تقنين"'));
check(
  'ولا نقطةَ حذفٍ بعد تمام النصّ',
  mid.clippedStart && !mid.clippedEnd,
  'جمعُ الطرفين في راءٍ واحدة يَعِد ببقيّةٍ لا توجد',
);
check(
  'والمقتطف لا يتجاوز حدّه',
  far.segments.map((segment) => segment.text).join('').length <= 220,
);

/*
 * ★ والمطابقة في النصف الأوّل من المعروض، أيّاً كان الحدّ.
 *
 *   الشاشة تقصّ بعدد الأسطر لا بعدد المحارف. فمطابقةٌ في آخر المقتطف
 *   تقع في آخر سطرٍ أو بعده — فتُقصّ، ويعود القارئ إلى بطاقةٍ لا أثر
 *   فيها لما بحث عنه. وهو عين ما كُتب الملفّ لمنعه.
 */
const leadOf = (limit: number) => {
  const windowed = highlightSegments(FAR, parseSearchTerms('وزارة'), limit);
  let before = 0;
  for (const segment of windowed.segments) {
    if (segment.match) return before;
    before += segment.text.length;
  }
  return Number.POSITIVE_INFINITY;
};
check(
  'والمطابقة في النصف الأوّل من المعروض',
  leadOf(220) <= 110 && leadOf(140) <= 70,
  `البطاقة ${leadOf(220)}/220 والجدول ${leadOf(140)}/140 — وما بعد النصف يُقصّ بعدد الأسطر`,
);

/*
 * ما يُعرض مقطوعٌ من النصّ لا مُعاد تركيبه.
 *
 * فالمقاطع تُلصق في الشاشة بلا فاصل: مقطعٌ زائدٌ أو ناقصٌ حرفاً يُظهر
 * كلاماً لم يقله صاحب المنشور.
 */
check('وما يُعرض مقطوعٌ من النصّ حرفاً بحرف', HAY.includes(shown(HAY, 'وزارة')) && HAY.includes(shown(HAY, '"خطة تقنين"')));

check(
  'وبلا بحثٍ يُعرض أوّل النصّ كما كان',
  shown(HAY, '') === HAY && !highlightSegments(HAY, parseSearchTerms('')).clippedStart,
);
check(
  'ومطابقةٌ في غير النصّ لا تُفرغ البطاقة',
  shown('نصٌّ قصير', 'كهرباء') === 'نصٌّ قصير',
  'الكلمة قد تكون في اسم الكاتب أو في هاشتاغ — وكلاهما في عمود البحث لا في النصّ',
);

/*
 * والبطاقة تتلقّى ما بُحث عنه فعلاً — وإلّا فالإبراز شيفرةٌ لا تعمل.
 */
const card = readCode('src/components/posts/post-card.tsx');
const snippet = readCode('src/components/posts/post-snippet.tsx');
check('البطاقة تمرّر الحدّ إلى المقتطف', /<PostSnippet text=\{post\.text\} query=\{query\}/.test(card));
check(
  'والجدول يُبرز كالبطاقة بحدّ سطريه',
  /PostRow\(\{ post, query \}/.test(card) &&
    /<PostSnippet text=\{post\.text\} query=\{query\} limit=\{140\}/.test(card) &&
    /<PostRow[\s\S]{0,120}?query=\{filters\.q\}/.test(
      readCode('src/app/(app)/posts/posts-client.tsx'),
    ),
  'من بدّل الشكل إلى جدولٍ فقد ما يدلّه على موضع المطابقة',
);
check(
  'والمقتطف يفصل حذف الطرفين',
  /clippedStart && '… '/.test(snippet) && /clippedEnd && ' …'/.test(snippet),
  'نقطةُ حذفٍ بعد تمام النصّ تقول إنّ بعده بقيّة',
);
for (const screen of [
  'src/app/(app)/posts/posts-client.tsx',
  'src/app/(app)/stories/[id]/story-client.tsx',
  'src/app/(app)/entities/[id]/entity-client.tsx',
]) {
  check(
    `وشاشةُ ${screen.includes('posts-client') ? 'المنشورات' : screen.includes('story') ? 'القصّة' : 'الكيان'} تمرّر سطر البحث`,
    /<PostCard[\s\S]{0,200}?query=\{filters\.q\}/.test(readCode(screen)),
    'بطاقةٌ لا تتلقّى الحدّ لا تُبرز شيئاً — والميزة تُظنّ معطّلة',
  );
}

// ══════════════ النتيجة ══════════════

const failed = checks.filter((item) => !item.ok);

console.log('\n>> فحص البحث بعدّة كلمات\n');
for (const item of checks) {
  console.log(`  ${item.ok ? '✓' : '✗'} ${item.name}`);
  if (!item.ok && item.detail) console.log(`      ${item.detail}`);
}

console.log(`\n${checks.length - failed.length}/${checks.length} فحصاً ناجحاً`);
if (failed.length > 0) {
  console.log(`\n✗ ${failed.length} فحصاً فاشلاً\n`);
  process.exit(1);
}
console.log('');
