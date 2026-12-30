/**
 * فحص جمع الروابط في المساعد — على قاعدة حقيقية.
 *
 * ما يُفحص هنا وعدان: أن «كل الروابط» كلُّها فعلاً — لا خمسون منها ولا ما
 * سقطت منه كلمةٌ لاصقت نقطة — وأن من ضاق نطاقه لا يجمع روابط غيره.
 *
 * يُقرأ `VERIFY_DATABASE_URL` وحده لا `DATABASE_URL`، ويُحذف ما يُكتب في آخره.
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { buildSearchText } from '../src/lib/analysis/text';
import {
  linkCollectionSchema,
  linkViewParams,
  readLinkCollections,
  type LinkCollection,
} from '../src/lib/domain/link-collection';
import { parseSearchTerms } from '../src/lib/domain/search-terms';
import { endOfDay, startOfDay } from '../src/lib/domain/time-zone';

const url = process.env.VERIFY_DATABASE_URL;
if (!url) {
  console.error('\n✗ هذا الفحص يحتاج قاعدة اختبار: VERIFY_DATABASE_URL="postgresql://…/db_test"\n');
  process.exit(1);
}
process.env.DATABASE_URL = url;
process.env.SESSION_SECRET ??= randomBytes(32).toString('hex');

const checks: { name: string; ok: boolean; detail?: string }[] = [];
const check = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

interface Result {
  error?: string;
  matched: number;
  postsWithoutLink: number;
  accounts: string;
  byGroup: { group: string; posts: number }[];
  period: unknown;
  askedTerms: { term: string; posts: number }[];
  similarTerms: { term: string; posts: number }[];
}

async function main() {
  const { prisma } = await import('../src/lib/db');
  const { ASSISTANT_TOOLS, runTool } = await import('../src/lib/assistant/tools');
  const { buildPostWhere } = await import('../src/lib/queries/posts');
  const { postFiltersSchema } = await import('../src/lib/validation/posts');

  const tag = `vl${randomBytes(4).toString('hex')}`;
  // كلمةٌ لا ترد في قاعدة الاختبار، فالأعداد أعدادُ هذا الفحص وحده
  const word = `كهرباء${tag}`;
  const platform = await prisma.platform.create({ data: { code: tag, name: tag } });

  try {
    const account = (name: string) =>
      prisma.account.create({
        data: { name: `${tag}-${name}`, url: `https://links.test/${tag}/${name}`, platformId: platform.id },
      });
    const [mine, other] = await Promise.all([account('mine'), account('other')]);

    let serial = 0;
    const row = (
      text: string,
      options: { hashtags?: string[]; accountId?: string; isHidden?: boolean; url?: string | null; at?: Date | null } = {},
    ) => {
      serial += 1;
      const hashtags = options.hashtags ?? [];
      return {
        accountId: options.accountId ?? mine.id,
        platformId: platform.id,
        dedupeKey: `${tag}-${serial}`,
        text,
        hashtags,
        searchText: buildSearchText({ text, hashtags }),
        isHidden: options.isHidden ?? false,
        url: options.url === undefined ? `https://links.test/${tag}/p/${serial}` : options.url,
        publishedAt: options.at === undefined ? new Date('2024-03-10T10:00:00Z') : options.at,
      };
    };

    await prisma.post.createMany({
      data: [
        row(`انقطاع ال${word}.`),
        row(`بيان #وزارة_${word}`, { hashtags: [`وزارة_${word}`] }),
        row(`«${word}»، حلب`, { at: new Date('2026-05-02T10:00:00Z') }),
        row(`بلا تاريخ ${word}`, { at: null }),
        row(`بلا رابط ${word}`, { url: null }),
        row(`تقنين${tag} في الحي`),
        row(`مخفي ${word}`, { isHidden: true }),
        row(`حساب آخر ${word}`, { accountId: other.id }),
        ...Array.from({ length: 120 }, (_, index) => row(`خبر${tag} رقم ${index}`)),
      ],
    });

    const collect = async (args: Record<string, unknown>, scope: string[] | null = null) => {
      const shown: LinkCollection[] = [];
      const result = (await runTool('collect_links', args, {
        scope: scope as never,
        userId: 'x',
        onLinks: (collection) => shown.push(collection),
      })) as Result;
      return { result, shown };
    };
    /** ما تراه البطاقة: الوصفُ المحفوظ يُعاد تنفيذه كما تنفّذه مسارات المنشورات */
    const replay = (collection: LinkCollection, view = 0, scope: string[] | null = null) =>
      prisma.post.count({
        where: buildPostWhere(
          postFiltersSchema.parse(linkViewParams(collection, collection.views[view]!)),
          scope as never,
        ),
      });

    const plain = await collect({ terms: [word] });
    check('يجمع كل المطابق: بنقطة، وبتنصيص، وفي هاشتاغ مركّب، وبلا تاريخ', plain.result.matched === 6, `وجد ${plain.result.matched} من 6`);
    check('ولا يعدّ المخفي', plain.result.matched === 6);
    check('ويقول كم منشوراً بلا رابط', plain.result.postsWithoutLink === 1);
    check('والافتراض كل ما في القاعدة لا آخر شهر', plain.shown[0]?.filters.range === 'all');
    check('ولفظٌ واحد لا شرائح له', plain.shown[0]?.views.length === 1);

    const hash = await collect({ terms: [`#وزارة_${word}`] });
    check('والهاشتاغ يُطابَق بلا رمزه', hash.result.matched === 1);
    const phrase = await collect({ terms: [`وزارة ${word}`] });
    check('والعبارة تجد الهاشتاغ المركّب', phrase.result.matched === 1);

    const many = await collect({ terms: [`خبر${tag}`] });
    check('ولا يقف عند خمسين', many.result.matched === 120);
    check('ولا يمرّ على النموذج إلا عيّنة', JSON.stringify(many.result).length < 2000);
    check('ولا رابط فيما يُعاد إلى النموذج', !JSON.stringify(many.result).includes('https://'));

    const similar = await collect({ terms: [word], similar: [`تقنين${tag}`, 'سوريا', word, `لايوجد${tag}`] });
    check('والمشابه يُضاف', similar.result.matched === 7);
    check(
      'ويُميَّز عمّا طُلب، ويسقط العامّ والمكرّر وما لم يُطابق',
      JSON.stringify(similar.result.similarTerms) === JSON.stringify([{ term: `تقنين${tag}`, posts: 1 }]),
      JSON.stringify(similar.result.similarTerms),
    );
    const views = similar.shown[0]!.views;
    check('وشرائحه: الكل ثم المطلوب ثم المشابه', views.map((view) => view.kind).join() === 'all,asked,similar');
    check(
      'وكل شريحة تعيد عددها حين تُفتح',
      (await Promise.all(views.map((_, index) => replay(similar.shown[0]!, index)))).join() ===
        views.map((view) => view.count).join(),
    );

    const within = await collect({ terms: [word, `تقنين${tag}`], mustInclude: ['حلب'] });
    check('وما يجب أن يرد يضيّق كل الألفاظ', within.result.matched === 1);

    const dated = await collect({ terms: [word], from: '2026-05-01', to: '2026-05-31' });
    check('والفترة تُطبَّق', dated.result.matched === 1 && (await replay(dated.shown[0]!)) === 1);

    // ── النطاق ──
    const scoped = await collect({ terms: [word] }, [other.id]);
    check('ومن ضاق نطاقه لا يجمع إلا منه', scoped.result.matched === 1);
    const stolen = await collect({ terms: [word], accountIds: [mine.id] }, [other.id]);
    check('ولا بطلب حسابٍ خارجه', Boolean(stolen.result.error) && stolen.shown.length === 0);
    check('والبطاقة المحفوظة تُعاد بنطاق فاتحها', (await replay(plain.shown[0]!, 0, [other.id])) === 1);

    // ── بلا موضوع: كلّ ما نُشر في فترة، من مجموعات أو من الكل ──
    const week = { from: '2031-01-05', to: '2031-01-11' };
    const [first, second, loose] = await Promise.all([account('g1'), account('g2'), account('g3')]);
    const [ministries, eliteX] = await Promise.all(
      [`وزارات ${tag}`, `النخبة ${tag} تويتر`].map((name, index) =>
        prisma.accountGroup.create({ data: { code: `${tag}-${index}`, name, sortOrder: index } }),
      ),
    );
    const eliteFacebook = await prisma.accountGroup.create({
      data: { code: `${tag}-2`, name: `النخبة ${tag} فيسبوك`, sortOrder: 2 },
    });
    await prisma.account.update({ where: { id: first.id }, data: { groupId: ministries!.id } });
    await prisma.account.update({ where: { id: second.id }, data: { groupId: eliteX!.id } });
    await prisma.post.createMany({
      data: [
        row('خبر الوزارة', { accountId: first.id, at: startOfDay('2031-01-05') }),
        row('خبر آخر للوزارة', { accountId: first.id, at: endOfDay('2031-01-11') }),
        row('قبل الفترة', { accountId: first.id, at: endOfDay('2031-01-04') }),
        row('بعد الفترة', { accountId: first.id, at: startOfDay('2031-01-12') }),
        row('تغريدة', { accountId: second.id, at: new Date('2031-01-07T10:00:00Z') }),
        row('حساب بلا مجموعة', { accountId: loose.id, at: new Date('2031-01-08T10:00:00Z') }),
        row('مخفي', { accountId: loose.id, at: new Date('2031-01-08T10:00:00Z'), isHidden: true }),
      ],
    });

    const every = await collect(week);
    check('بلا لفظٍ تُجمع كل منشورات الفترة، ويومُ آخرها داخلٌ فيها', every.result.matched === 4, `وجد ${every.result.matched}`);
    check('ومنها ما لا مجموعة لحسابه', every.result.accounts === 'كل الحسابات');
    check(
      'ولكل مجموعةٍ نشرت شريحةٌ بعددها',
      JSON.stringify(every.result.byGroup) ===
        JSON.stringify([{ group: ministries!.name, posts: 2 }, { group: eliteX!.name, posts: 1 }]),
      JSON.stringify(every.result.byGroup),
    );
    check(
      'والشريحة حين تُفتح تعيد مجموعتها وحدها',
      (await Promise.all(every.shown[0]!.views.map((_, index) => replay(every.shown[0]!, index)))).join() === '4,2,1',
    );
    check('ونصٌّ فارغ في حقلٍ كأنه لم يُكتب', (await collect({ ...week, terms: [''], groups: [' '], accountIds: [''] })).result.matched === 4);

    const one = await collect({ ...week, groups: [`مجموعة الوزارات ${tag}`] });
    check('والمجموعة تُعرف باسمها ولو سبقته «مجموعة» و«ال»', one.result.matched === 2 && one.shown[0]!.views.length === 1);
    check('واسمها على البطاقة', one.shown[0]!.accounts === ministries!.name, one.shown[0]!.accounts);
    const elite = await collect({ ...week, groups: [`النخبة ${tag}`] });
    check(
      'واسمٌ جامع يشمل مجموعاته كلّها، ومن لم تنشر يظهر صفرها',
      JSON.stringify(elite.result.byGroup) ===
        JSON.stringify([{ group: eliteX!.name, posts: 1 }, { group: eliteFacebook.name, posts: 0 }]),
      JSON.stringify(elite.result.byGroup),
    );
    const two = await collect({ ...week, groups: [ministries!.name, eliteX!.name] });
    const onPlatform = await collect({ ...week, platformCode: tag });
    check('والمنصّة إن حُدّدت تُذكر معها', onPlatform.shown[0]!.accounts === `كل الحسابات · ${tag}`, onPlatform.shown[0]!.accounts);
    check('ومجموعتان معاً', two.result.matched === 3 && (await replay(two.shown[0]!)) === 3);
    const topic = await collect({ ...week, groups: [ministries!.name], terms: ['آخر'] });
    check('والموضوع داخل مجموعةٍ وفترة', topic.result.matched === 1);
    const named = await collect({ ...week, accountIds: [first.id, loose.id] });
    check('وحساباتٌ بعينها بأسمائها على البطاقة', named.result.matched === 3 && named.shown[0]!.accounts!.includes(loose.name));

    const unknown = await collect({ ...week, groups: [`لاوجود${tag}`] });
    check('ومجموعةٌ مجهولة تُردّ بأسماء الموجود، لا بصفر', Boolean(unknown.result.error?.includes(ministries!.name)));
    check('ومعرّفٌ مجهول يُقال ولا يُسقَط صامتاً', Boolean((await collect({ ...week, accountIds: [first.id, 'اسم حساب'] })).result.error));
    check('وفترةٌ معكوسة كذلك', Boolean((await collect({ from: week.to, to: week.from })).result.error));
    check(
      'ومن ضاق نطاقه يجمع «كل الحسابات» من نطاقه وحده',
      (await collect(week, [second.id])).result.matched === 1 &&
        (await collect({ ...week, groups: [ministries!.name] }, [second.id])).result.matched === 0,
    );
    check('والبطاقة المحفوظة بالمجموعة تُعاد بنطاق فاتحها', (await replay(one.shown[0]!, 0, [second.id])) === 0);

    // ── مدخلات النموذج ──
    const symbols = await collect({ terms: [`-${word}|"س`, '⚡', ''] });
    check(
      'ورموز البحث في اللفظ لا تقلب معناه',
      symbols.shown.every((item) => parseSearchTerms(item.views[0]!.q).exclude.length === 0) &&
        (await collect({ terms: [`-${word}`] })).result.matched === 6,
    );
    check('ولفظٌ لا يصلح خطأٌ يُقرأ لا كلُّ المنشورات', Boolean((await collect({ terms: ['#', '⚡'] })).result.error));
    check('ومنصّة مجهولة كذلك', Boolean((await collect({ terms: [word], platformCode: 'zz' })).result.error));
    check('وتاريخٌ مشوَّه كذلك', Boolean((await collect({ terms: [word], from: 'أمس' })).result.error));
    const long = await collect({
      terms: [word, ...Array.from({ length: 30 }, (_, index) => `عبارة طويلة جداً لا يراد بها شيء هنا ${index}`)],
    });
    check('والسطر لا يتجاوز ما تقبله شاشة المنشورات', long.shown[0]!.views.every((view) => view.q.length <= 300));
    check('ولا بطاقة لما لا يُطابق', (await collect({ terms: [`لاشيء${tag}`] })).shown.length === 0);

    // ── الحفظ والعرض ──
    check('وما يُحفظ يُقرأ كما هو', isDeepStrictEqual(readLinkCollections({ links: similar.shown }), similar.shown));
    check('ولا يُقرأ غيره من metadata', readLinkCollections({ chatModel: 'x', links: [{ a: 1 }] }).length === 0);
    check('والوصف يوافق مخطّطه', similar.shown.every((item) => linkCollectionSchema.safeParse(item).success));
    check('والأداة معروضة على النموذج', ASSISTANT_TOOLS.some((tool) => tool.name === 'collect_links'));
  } finally {
    await prisma.post.deleteMany({ where: { platformId: platform.id } });
    await prisma.account.deleteMany({ where: { platformId: platform.id } });
    await prisma.accountGroup.deleteMany({ where: { code: { startsWith: `${tag}-` } } });
    await prisma.platform.delete({ where: { id: platform.id } });
    await prisma.$disconnect();
  }

  const route = read('src/app/api/posts/links/route.ts');
  check(
    'ومسار النسخ محروس بالصلاحية والنطاق والحدّ والتدقيق',
    /POSTS_VIEW/.test(route) && /getAccountScope\(\)/.test(route) && /rateLimit\(/.test(route) && /audit\(/.test(route),
  );
  check('ولا يخرج إلا رابطٌ آمن', /safeExternalUrl/.test(route) && /safeExternalUrl/.test(read('src/components/assistant/LinksCard.tsx')));
  check(
    'والمحادثة لا تكشف بقيّة metadata',
    /messages\.map\(\(\{ metadata, \.\.\.message \}\)/.test(read('src/app/api/assistant/conversations/[id]/route.ts')),
  );

  const failed = checks.filter((item) => !item.ok);
  for (const item of checks) {
    console.log(`  ${item.ok ? '✓' : '✗'} ${item.name}${!item.ok && item.detail ? `\n      ${item.detail}` : ''}`);
  }
  console.log(failed.length ? `\n✗ ${failed.length} فحصاً فاشلاً\n` : `\n${checks.length}/${checks.length} فحصاً ناجحاً\n`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
