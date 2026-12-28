/**
 * فحص طابور التصنيف — على قاعدةٍ حقيقية لا على نصّ الشيفرة.
 *
 * ★ ولماذا هذا الفحص وحده يحتاج قاعدة؟
 *
 *   لأنّ ما انكسر ثلاث مرّات لا يُكشف بقراءة نصّ. فحصٌ يبحث عن
 *   `orderBy: { id: 'desc' }` يمرّ على شيفرةٍ ترتيبُها خاطئ تماماً — إن
 *   كان مولّد المعرّفات غير مرتَّب زمنياً — ويفشل على شيفرةٍ صحيحة كتبت
 *   الترتيب بصيغةٍ أخرى. وهو يقيس الحرف لا الأثر.
 *
 *   وهذا يُدخل منشوراتٍ **معرّفاتُها معكوسةٌ عمداً** عن تواريخ نشرها، ثمّ
 *   يسأل القاعدة: من يأتي أوّلاً؟ فإن كان الجواب «الأقدم» سقط الفحص —
 *   ولو كان نصّ الشيفرة يقول خلاف ذلك.
 *
 * ★ ولا يمسّ بيانات أحد.
 *
 *   كلّ ما يكتبه داخل معاملةٍ تُلغى في آخرها دائماً، نجح الفحص أو فشل.
 *   ويقرأ `VERIFY_DATABASE_URL` وحده — لا `DATABASE_URL` — فلا يصيب قاعدة
 *   الإنتاج بخطأ متغيّرٍ منسيّ في الصدفة.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient, type Prisma } from '../src/generated/prisma';
import { storedFilters, targetWhere } from '../src/lib/analysis/run';
import { WRITABLE_SENTIMENT } from '../src/lib/analysis/persist';
import { NEWEST_FIRST } from '../src/lib/queries/post-order';
import { postFiltersSchema } from '../src/lib/validation/posts';
import { buildPostWhere, postSearchWhere } from '../src/lib/queries/posts';
import { buildSearchText, normalizeForSearch } from '../src/lib/analysis/text';

const url = process.env.VERIFY_DATABASE_URL;
if (!url) {
  console.error(
    '\n✗ هذا الفحص يحتاج قاعدة اختبار.\n' +
      '  VERIFY_DATABASE_URL="postgresql://…/db_test" npm run verify:queue\n\n' +
      '  ولا يقرأ DATABASE_URL عمداً: ما يكتبه يُلغى في آخره، ولكنّ\n' +
      '  تشغيله على قاعدة الإنتاج بالخطأ لا يستحقّ أن يكون ممكناً.\n',
  );
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

const checks: { name: string; ok: boolean; detail?: string }[] = [];
function check(name: string, ok: boolean, detail?: string) {
  checks.push({ name, ok, detail });
}

/** عَلَمُ الإلغاء — يُرمى في آخر المعاملة فتُلغى كتابتُها كلها */
class Rollback extends Error {}

const d = (iso: string) => new Date(iso);

async function main() {
  try {
    await prisma.$transaction(
      async (tx) => {
        const platform = await tx.platform.create({
          data: { code: `vq-${Date.now()}`, name: 'فحص الطابور' },
        });
        const account = await tx.account.create({
          data: { platformId: platform.id, name: 'حساب فحص', url: 'https://example.invalid/vq' },
        });

        /*
         * ★ المعرّفات معكوسةٌ عمداً عن تواريخ النشر.
         *
         *   الأحدث نشراً يحمل أصغر معرّف، والأقدم يحمل أكبره. فترتيبٌ
         *   يعتمد على المعرّف — كالذي كان — يُخرج الأقدم أوّلاً، ويسقط
         *   هذا الفحص. وهو ما يجعله فحصاً لا توكيداً.
         */
        const rows = [
          { key: 'A', id: 'vq-aaaa', word: 'ألِف', publishedAt: d('2026-10-04T09:00:00Z') }, // الأحدث
          { key: 'B', id: 'vq-bbbb', word: 'باء', publishedAt: d('2026-10-02T09:00:00Z') },
          { key: 'C', id: 'vq-cccc', word: 'جيم', publishedAt: d('2026-09-20T09:00:00Z') }, // الأقدم
          { key: 'D', id: 'vq-dddd', word: 'دال', publishedAt: null }, // بلا تاريخ نشر
        ];

        for (const row of rows) {
          await tx.post.create({
            data: {
              id: row.id,
              accountId: account.id,
              platformId: platform.id,
              dedupeKey: row.key,
              // كلمةٌ مميّزة لكلٍّ: حدُّ البحث حرفان، والحرف الواحد يُسقَط فيتّسع الفلتر بلا أن يُقال
              text: `منشور ${row.word}`,
              // كما في الإنتاج: كلّ منشورٍ يُكتب ومعه عمودُ بحثه
              searchText: buildSearchText({ text: `منشور ${row.word}` }),
              publishedAt: row.publishedAt,
            },
          });
        }

        const name = (id: string) => rows.find((row) => row.id === id)?.key ?? id;
        const stored = storedFilters(postFiltersSchema.parse({ range: 'all' }), null);

        async function queue(where: Prisma.PostWhereInput): Promise<string> {
          const found = await tx.post.findMany({
            where: { AND: [where, { accountId: account.id }] },
            select: { id: true },
            orderBy: NEWEST_FIRST,
          });
          return found.map((row) => name(row.id)).join('');
        }

        // ── ١) الترتيب: الأحدث نشراً أوّلاً، والفارغ قبله ──

        const order = await queue(targetWhere(stored, false));
        check(
          'الطابور يبدأ بالأحدث نشراً لا بالأقدم',
          order === 'DABC',
          `المتوقَّع DABC — بلا تاريخ، ثمّ ٤ تشرين، ثمّ ٢ تشرين، ثمّ ٢٠ أيلول. والناتج ${order}`,
        );
        check(
          'ولا يتبع ترتيب المعرّف',
          order !== 'DCBA',
          'DCBA هو ما يُخرجه الترتيب بالمعرّف — أي الأقدم نشراً أوّلاً، وهو العطب نفسه',
        );

        // ── ٢) الطابور يضيق بالعمل، فلا يحتاج مؤشّراً ──

        await tx.post.update({
          where: { id: 'vq-aaaa' },
          data: { analyzedAt: d('2026-10-04T10:00:00Z') },
        });
        const afterOne = await queue(targetWhere(stored, false));
        check(
          'والمنشور يخرج من الطابور بمجرّد تصنيفه',
          afterOne === 'DBC',
          `المتوقَّع DBC بعد خروج A، والناتج ${afterOne}`,
        );

        // ── ٣) جولة الإعادة تُفرِغ نفسها كذلك ──

        const reStored = storedFilters(
          postFiltersSchema.parse({ range: 'all' }),
          null,
          null,
          d('2026-10-04T09:30:00Z'),
        );
        const reBefore = await queue(targetWhere(reStored, true));
        check(
          'وجولة الإعادة تشمل المنتظرين ومن صُنّف قبل حدّها',
          reBefore === 'DBC',
          `A صُنّف الساعة ١٠:٠٠ والحدّ ٠٩:٣٠، فهو خارجها. والمتوقَّع DBC، والناتج ${reBefore}`,
        );

        await tx.post.update({
          where: { id: 'vq-bbbb' },
          data: { analyzedAt: d('2026-10-04T09:00:00Z') },
        });
        const reAfter = await queue(targetWhere(reStored, true));
        check(
          'ومن صُنّف قبل الحدّ يبقى فيها',
          reAfter === 'DBC',
          `B صُنّف الساعة ٠٩:٠٠ أي قبل الحدّ، فيبقى. والناتج ${reAfter}`,
        );

        await tx.post.update({
          where: { id: 'vq-bbbb' },
          data: { analyzedAt: d('2026-10-04T11:00:00Z') },
        });
        const reDrained = await queue(targetWhere(reStored, true));
        check(
          'وتخرج منها بإعادة تصنيفها — فتفرغ بالعمل نفسه',
          reDrained === 'DC',
          `بعد إعادة تصنيف B صار وقتُه بعد الحدّ، فالمتوقَّع DC والناتج ${reDrained}`,
        );

        // ── ٤) حدّ الاستخراج لا يُلغيه شرط الطابور ──

        // B عاد إلى الطابور، فيُقاس حدُّ الاستخراج وحده لا بقايا ما قبله
        await tx.post.update({ where: { id: 'vq-bbbb' }, data: { analyzedAt: null } });

        const sinceStored = storedFilters(
          postFiltersSchema.parse({ range: 'all' }),
          null,
          new Date(Date.now() - 60_000),
        );
        const sinceAll = await queue(targetWhere(sinceStored, false));
        check(
          'وحدّ «المستخرج بعد» يجتمع مع شرط الطابور لا يُلغيه',
          sinceAll === 'DBC',
          `كلّها استُوردت الآن، فيبقى الطابور DBC. والناتج ${sinceAll}`,
        );

        // ── ٥) البحث النصّي لا يسقط تحت شرط الإعادة ──

        /*
         * ★ هذا ما كاد يقع حين صار لشرط الإعادة `OR`.
         *
         *   البحث النصّي يكتب `OR` أيضاً. ولو رُكّبت الشروط بالنشر لمحا
         *   أحدهما الآخر: جولةٌ على كلمةٍ بعينها تصير جولةً على كلّ شيء،
         *   وتُنفق على آلافٍ لم يطلبها أحد.
         */
        const searched = await queue(
          targetWhere(
            storedFilters(
              /*
               * `qMode: 'any'` لا الافتراضي — وهذا هو بيت القصيد.
               *
               * نمط «كلّها» يكتب الشرط في `AND`، ونمط «أيّها» يكتبه في
               * `OR` — وهو المفتاح الذي يكتبه شرطُ الإعادة. فبالنمط
               * الافتراضي لا يتصادم المفتاحان، ويمرّ الفحص على شيفرةٍ
               * تدمج بالنشر كما يمرّ على شيفرةٍ تدمج بـ`AND`: توكيدٌ
               * يبدو صحيحاً ولا يحرس شيئاً. وقد كان كذلك أوّل مرّة،
               * فكشفه كسرُ الشيفرة عمداً ورؤيةُ الفحص يمرّ.
               */
              postFiltersSchema.parse({ range: 'all', q: 'جيم', qMode: 'any' }),
              null,
              null,
              d('2026-10-04T09:30:00Z'),
            ),
            true,
          ),
        );
        check(
          'والبحث النصّي لا يسقط تحت شرط إعادة التصنيف',
          searched === 'C',
          `المتوقَّع C وحده — وهو الوحيد الذي يحمل الكلمة. والناتج «${searched}»، وزيادتُه تعني أنّ الكلمة سقطت تحت شرط الإعادة`,
        );

        const searchPending = await queue(
          targetWhere(
            storedFilters(postFiltersSchema.parse({ range: 'all', q: 'دال', qMode: 'any' }), null),
            false,
          ),
        );
        check(
          'ويعمل في الطابور كما يعمل خارجه',
          searchPending === 'D',
          `المتوقَّع D وحده، والناتج «${searchPending}»`,
        );

        // ── ٦) العمود وصفّ التحليل لا يفترقان ──

        /*
         * ويُستثنى حسابُ الفحص: صفوفُه كُتب فيها `analyzedAt` باليد بلا
         * صفّ تحليل، وهي أداةُ الفحص لا موضوعه. والموضوع ما في القاعدة
         * فعلاً — ولذلك يُقرأ هذا الفحص على نسخةٍ مملوءة لا على قاعدةٍ
         * فارغة، وعلى الفارغة يمرّ بلا أن يقول شيئاً.
         */
        const stray = await tx.$queryRaw<{ count: bigint }[]>`
          SELECT COUNT(*)::bigint AS count
          FROM "posts" p
          LEFT JOIN "post_analyses" a ON a."postId" = p."id"
          WHERE (p."analyzedAt" IS NULL) <> (a."postId" IS NULL)
            AND p."accountId" <> ${account.id}
        `;
        check(
          'و«مرّ على التصنيف» يطابق وجود صفّ التحليل في القاعدة كلها',
          (stray[0]?.count ?? 0n) === 0n,
          `${stray[0]?.count ?? 0n} منشوراً يقول عمودُه شيئاً ويقول جدولُ التحاليل خلافه — وهو ما يُبقي منشوراً يُصنَّف كلّ دورة بثمنٍ كامل`,
        );

        // ══════════ البحث: التطبيع والمرادفات ══════════

        /*
         * ★ قاعدةُ التطبيع مكتوبةٌ في موضعين، فيُشغَّل الموضعُ الحقيقي.
         *
         *   الترحيل يملأ `searchText` لكلّ صفٍّ قائم بتعبير SQL، وما
         *   يُكتب بعده يمرّ بـ`normalizeForSearch` في العُقدة. ولو
         *   اختلفا لصار نصفُ الجدول مطبَّعاً بقاعدة ونصفُه بأخرى، والبحث
         *   يجد في أحدهما ولا يجد في الآخر بلا سببٍ ظاهر.
         *
         *   ★ ولا يُنسَخ تعبيرُ الترحيل إلى هنا — بل يُقرأ من ملفّه
         *     ويُشغَّل كما هو. نسخةٌ ثالثة من القاعدة تعني فحصاً يقارن
         *     نسختين ويترك الثالثة — وهي التي تعمل على قاعدة الإنتاج.
         *     وقد كُتب هذا الفحص بنسخةٍ أوّلَ مرّة، فأخطأ في `\\s` حيث
         *     لا تعني في جافاسكربت ما تعنيه في SQL.
         */
        const SAMPLES = [
          'وزارةُ الكهرباءِ تُعلن',
          'مـــرحبا بالأصدقاء',
          'المرسوم ١٩ لعام ٢٠٢٦',
          'المرسوم ۱۹ لعام ۲۰۲۶',
          'إعلان آخر عن أُسرة',
          'مسافات    متعدّدة   هنا',
          'ؤئ همزات مختلفة ى',
        ];

        for (const [index, sample] of SAMPLES.entries()) {
          await tx.post.create({
            data: {
              id: `vq-n${index}`,
              accountId: account.id,
              platformId: platform.id,
              dedupeKey: `N${index}`,
              text: sample,
            },
          });
        }

        // جملةُ الملء من ملفّ الترحيل نفسه، لا نسخةً منها
        const migrationSql = readFileSync(
          join(process.cwd(), 'prisma/migrations/20261004190000_post_search_text/migration.sql'),
          'utf8',
        );
        const fillStatement =
          migrationSql.slice(migrationSql.indexOf('UPDATE "posts"')).split(';')[0] ?? '';
        check(
          'جملةُ ملء عمود البحث مقروءةٌ من الترحيل',
          fillStatement.includes('searchText') && fillStatement.includes('translate'),
          'لو لم تُقرأ لمرّ الفحص على نسخةٍ ثالثة من القاعدة ولم يفحص التي تعمل',
        );
        await tx.$executeRawUnsafe(`${fillStatement};`);

        const filled = await tx.post.findMany({
          where: { dedupeKey: { startsWith: 'N' } },
          select: { dedupeKey: true, text: true, searchText: true },
        });
        /*
         * والمقارنة على التطبيع وحده لا على التجذير معه.
         *
         * ترحيلُ التطبيع يُنتج نصّاً مطبَّعاً، وترحيلُ التجذير يعمل عليه
         * بعده. فمقارنةُ ناتجِ الأوّل بـ`buildSearchText` — وهي تطبّع
         * وتُجذّر — تقيس خطوتين بخطوة.
         */
        const mismatches = filled.filter(
          (row) => row.searchText !== normalizeForSearch(row.text ?? ''),
        );
        check(
          'وتطبيعُ الترحيل يطابق تطبيع العُقدة حرفاً بحرف',
          mismatches.length === 0,
          mismatches
            .map((row) => `«${row.text}» → SQL «${row.searchText}» · العُقدة «${normalizeForSearch(row.text ?? '')}»`)
            .join(' | ') || undefined,
        );

        // ── منشوراتٌ تختبر الاسترجاع فعلاً ──

        const SEARCH_ROWS = [
          { key: 'E', text: 'انقطاع التيار الكهربائي في الحيّ منذ ساعتين' },
          { key: 'F', text: 'وزاره الكهرباء تعلن تقنيناً جديداً' },
          { key: 'G', text: 'المرسوم ١٩ لعام ٢٠٢٦ بشأن المياه' },
          { key: 'H', text: 'حفلٌ فنّيّ في دار الأوبرا' },
        ];
        for (const [index, row] of SEARCH_ROWS.entries()) {
          await tx.post.create({
            data: {
              id: `vq-s${index}`,
              accountId: account.id,
              platformId: platform.id,
              dedupeKey: row.key,
              text: row.text,
              publishedAt: d('2026-10-01T09:00:00Z'),
              searchText: buildSearchText({ text: row.text }),
            },
          });
        }

        const keys = SEARCH_ROWS.map((row) => row.key);
        async function search(q: string, mode: 'all' | 'any' = 'all'): Promise<string> {
          const filters = postFiltersSchema.parse({ range: 'all', q, qMode: mode });
          const found = await tx.post.findMany({
            where: {
              AND: [buildPostWhere(filters, null), { dedupeKey: { in: keys } }],
            },
            select: { dedupeKey: true },
            orderBy: { dedupeKey: 'asc' },
          });
          return found.map((row) => row.dedupeKey).join('');
        }

        check(
          'والبحث يجد ما اختلفت همزتُه وتاؤه',
          (await search('وزارة')) === 'F',
          'المنشور كُتب «وزاره»، والمنصّة تطبّع عند الاستيراد — فالكلمة التي ربطته لا يجدها من كتبها',
        );
        check(
          'ويجد الرقم بصوره الثلاث',
          (await search('19')) === 'G' &&
            (await search('١٩')) === 'G' &&
            (await search('۱۹')) === 'G',
          'لوحات المفاتيح تختلف، ومن بحث بصورةٍ يريد الصور كلّها',
        );
        check(
          'والمرادفات تجمع ما تفرّق لفظه',
          (await search('كهرباء|كهربائي')) === 'EF',
          'هذا هو الموضوع: عائلةُ ألفاظٍ واحدة يكفي أحدها',
        );
        check(
          'والشرطان يضيّقان لا يوسّعان',
          (await search('كهرباء|كهربائي انقطاع|تقنين')) === 'EF',
        );
        check(
          'ومجموعةٌ لا يحقّقها إلا واحد تُرجعه وحده',
          (await search('كهرباء|كهربائي تقنين')) === 'F',
        );
        check(
          'والاستبعاد يُخرج ما طُلب إخراجه',
          (await search('كهرباء|كهربائي -تقنين')) === 'E',
        );
        check(
          'و«أيٌّ منها» يُسطّح المجموعات',
          (await search('كهرباء|كهربائي الأوبرا', 'any')) === 'EFH',
          'حين يكفي أيٌّ منها يسقط الفرق بين مجموعةٍ ومجموعة',
        );
        check(
          'والعبارة تُطابَق بمسافاتها',
          (await search('"انقطاع التيار"')) === 'E' && (await search('"تقنين التيار"')) === '',
        );

        // ══════════ التجذير: SQL والدالّة يقولان الشيء نفسه ══════════

        /*
         * ★ قاعدة التجذير مكتوبةٌ في موضعين، فيُشغَّل الموضعُ الحقيقي.
         *
         *   الترحيل يُجذّر عمود البحث لكلّ صفٍّ قائم بتعبير SQL، وما
         *   يُكتب بعده يمرّ بـ`lightStem` في العُقدة. ولو اختلفا لصار
         *   نصفُ الجدول مجذَّراً بقاعدة ونصفُه بأخرى — والبحث يجد في
         *   أحدهما ولا يجد في الآخر بلا سببٍ ظاهر.
         *
         *   ★ ولا يُنسَخ التعبير إلى هنا: يُقرأ من ملفّ الترحيل
         *     ويُشغَّل كما هو. وقد كشف هذا الفحصُ — أوّل مرّة — أنّ
         *     المجذّر نفسه كان يأكل أوائل الكلمات («الوزارة» ← «زاره»).
         */
        const STEM_SAMPLES = [
          'المعلم في المدرسه',
          'سعر الدينار اليوم',
          'اجتماع الوزاره',
          'بالوزاره اجتماع قرار',
          'وبالوزاره اجتماع',
          'والكهرباء مقطوعه',
          'منشورات كثيره',
          'مستشفي الاطفال',
          'حاله الطوارء',
          'والد الطفل بالغ الف',
          'اللاذقيه ودمشق',
          'مسءولون في الوزارات',
        ];

        for (const [index, sample] of STEM_SAMPLES.entries()) {
          await tx.post.create({
            data: {
              id: `vq-st${index}`,
              accountId: account.id,
              platformId: platform.id,
              dedupeKey: `T${index}`,
              text: sample,
              searchText: normalizeForSearch(sample),
            },
          });
        }

        const stemSql = readFileSync(
          join(process.cwd(), 'prisma/migrations/20261012140000_post_search_stems/migration.sql'),
          'utf8',
        );
        const stemStatement =
          stemSql.slice(stemSql.indexOf('UPDATE "posts"')).split(';')[0] ?? '';
        check(
          'جملةُ التجذير مقروءةٌ من الترحيل',
          stemStatement.includes('regexp_replace') && stemStatement.includes('searchText'),
          'بلا قراءتها يفحص الفحصُ نسخته لا الشيفرة التي تعمل على الإنتاج',
        );
        await tx.$executeRawUnsafe(`${stemStatement};`);

        const stemmed = await tx.post.findMany({
          where: { dedupeKey: { startsWith: 'T' }, accountId: account.id },
          select: { dedupeKey: true, text: true, searchText: true },
        });
        const stemGaps = stemmed.filter((row) => {
          const expected = buildSearchText({ text: row.text });
          return row.searchText !== expected;
        });
        check(
          'وتجذيرُ الترحيل يطابق تجذير الدالّة حرفاً بحرف',
          stemGaps.length === 0,
          stemGaps
            .map(
              (row) =>
                `«${row.text}» → SQL «${row.searchText}» · العُقدة «${buildSearchText({ text: row.text })}»`,
            )
            .join(' | ') || undefined,
        );

        // ══════════ الترقيم فاصلٌ لا جزءٌ من الكلمة ══════════

        const PUNCTUATION_SAMPLES = [
          { text: 'انقطاع الكهرباء.', query: 'الكهرباء' },
          { text: 'الكهرباء، والماء؛ والوقود؟', query: 'كهرباء' },
          { text: 'أزمة (الكهرباء)!', query: 'الكهرباء' },
          { text: 'عادت الكهرباء⚡️ إلى الحيّ 🇸🇾', query: 'الكهرباء' },
          { text: 'الكهرباء\u200f: بيان\nجديد', query: 'الكهرباء بيان' },
          { text: 'بيان #وزارة_الكهرباء…', query: 'وزارة الكهرباء' },
          { text: '«وزارة الكهرباء» تعلن', query: '#وزارة_الكهرباء' },
          { text: 'منشورات، وقرارات/بيانات', query: 'منشور' },
          { text: 'بلغ ٣٫٥٪ (COVID-19) عبر https://sana.sy/a?b=1', query: 'covid-19' },
          { text: '#', query: null },
          { text: '⚡ … !', query: null },
        ];
        for (const [index, { text }] of PUNCTUATION_SAMPLES.entries()) {
          await tx.post.create({
            data: {
              id: `vq-p${index}`,
              accountId: account.id,
              platformId: platform.id,
              dedupeKey: `P${index}`,
              text,
              authorName: 'صفحة «سانا»',
              hashtags: index % 2 ? ['وزارة_الكهرباء', 'سوريا'] : [],
              detectedKeywords: index % 3 ? ['انقطاع التيار'] : [],
            },
          });
        }

        const punctuationSql = readFileSync(
          join(process.cwd(), 'prisma/migrations/20261228100000_post_search_punctuation/migration.sql'),
          'utf8',
        );
        await tx.$executeRawUnsafe(punctuationSql.slice(punctuationSql.indexOf('UPDATE "posts"')));

        const rebuilt = await tx.post.findMany({
          where: { accountId: account.id },
          select: { text: true, authorName: true, hashtags: true, detectedKeywords: true, searchText: true },
        });
        const rebuiltGaps = rebuilt.filter((row) => row.searchText !== buildSearchText(row));
        check(
          'وترحيلُ الترقيم يبني العمود كما تبنيه الدالّة حرفاً بحرف',
          rebuilt.length > PUNCTUATION_SAMPLES.length && rebuiltGaps.length === 0,
          rebuiltGaps
            .map((row) => `«${row.text}» → SQL «${row.searchText}» · العُقدة «${buildSearchText(row)}»`)
            .join(' | ') || undefined,
        );
        for (const { text, query } of PUNCTUATION_SAMPLES) {
          if (!query) continue;
          const found = await tx.post.count({
            where: { AND: [{ accountId: account.id, text }, postSearchWhere(query)] },
          });
          check(`والبحث عن «${query}» يجد «${text.replace(/\s+/g, ' ')}»`, found === 1);
        }

        // ══════════ مزامنة حكم المنشور مع صفّ تحليله ══════════

        /*
         * ★ شرطٌ بمنطق SQL الثلاثيّ أخفى كلّ تصنيفٍ جرى.
         *
         *   `NOT (sentimentSource = 'MANUAL')` تساوي NULL — لا TRUE —
         *   حين يكون العمود فارغاً، والصفّ لا يُطابَق إلا بـTRUE. وكلّ
         *   منشورٍ وارد عمودُه فارغ، فكان صفّ التحليل يُكتب صحيحاً
         *   ويبقى `posts.sentiment` على UNKNOWN إلى الأبد.
         *
         *   وأثرُه لم يكن في البطاقة وحدها: الفلترة بالمشاعر ونسب
         *   اللوحات والتقارير كلّها تقرأ ذلك العمود.
         *
         *   فيُفحص الشرطان هنا على قاعدة حقيقية — لأنّ الفرق بينهما لا
         *   يظهر في نصّ الشيفرة ولا في الأنواع، بل في منطق القاعدة.
         */
        const SOURCES = [
          { key: 'S1', source: null, label: 'وارد جديد (فارغ)' },
          { key: 'S2', source: 'RULES' as const, label: 'قديم بالقواعد' },
          { key: 'S3', source: 'MANUAL' as const, label: 'صحّحه مراجع' },
        ];
        for (const [index, row] of SOURCES.entries()) {
          await tx.post.create({
            data: {
              id: `vq-m${index}`,
              accountId: account.id,
              platformId: platform.id,
              dedupeKey: row.key,
              text: `منشور ${row.key}`,
              sentiment: row.source === 'MANUAL' ? 'POSITIVE' : 'UNKNOWN',
              ...(row.source ? { sentimentSource: row.source } : {}),
            },
          });
        }

        const touched = await tx.post.updateMany({
          where: {
            dedupeKey: { in: SOURCES.map((row) => row.key) },
            accountId: account.id,
            // الشرط مستورَدٌ من طبقة الحفظ لا منسوخٌ هنا — فكسرُها يُسقط هذا الفحص
            ...WRITABLE_SENTIMENT,
          },
          data: { sentiment: 'NEUTRAL', sentimentSource: 'AI' },
        });
        check(
          'شرطُ الكتابة يبلغ الوارد الجديد (وعمودُه فارغ)',
          touched.count === 2,
          `المتوقَّع صفّان — الفارغ والقديم. والناتج ${touched.count}. وصفٌّ واحد يعني أنّ الفارغ سقط، وهو العطب نفسه`,
        );

        const fresh = await tx.post.findFirst({
          where: { accountId: account.id, dedupeKey: 'S1' },
          select: { sentiment: true },
        });
        check(
          'فحكمُ المنشور يطابق ما قرّره التحليل',
          fresh?.sentiment === 'NEUTRAL',
          'بقاؤه UNKNOWN يعني بطاقةً تقول «غير محسوم» وصفحةً تقول «محايد» عن المنشور نفسه',
        );

        const corrected = await tx.post.findFirst({
          where: { accountId: account.id, dedupeKey: 'S3' },
          select: { sentiment: true, sentimentSource: true },
        });
        check(
          'وتصحيحُ المراجع لا يُكتب فوقه',
          corrected?.sentiment === 'POSITIVE' && corrected?.sentimentSource === 'MANUAL',
          'وهو ما أراده الشرط الأصلي، ويجب ألّا يضيع في الإصلاح',
        );

        /*
         * ★ والشرط الخاطئ يُجرَّب هنا صراحةً — فالتوكيد يقيس الفرق لا يصفه.
         *
         *   لو اكتُفي بفحص الشرط الصحيح لمرّ الفحص على شيفرةٍ أُعيدت إلى
         *   الشرط القديم في موضعٍ آخر. وتجربةُ الاثنين على الصفوف نفسها
         *   تُثبت أنّ الفرق حقيقيّ في القاعدة لا في الصياغة.
         */
        await tx.post.updateMany({
          where: { accountId: account.id, dedupeKey: { in: ['S1', 'S2'] } },
          data: { sentiment: 'UNKNOWN', sentimentSource: null },
        });
        const legacy = await tx.post.updateMany({
          where: {
            dedupeKey: { in: SOURCES.map((row) => row.key) },
            accountId: account.id,
            NOT: { sentimentSource: 'MANUAL' },
          },
          data: { sentiment: 'NEUTRAL', sentimentSource: 'AI' },
        });
        check(
          'والشرطُ القديم يُسقط الفارغ فعلاً — فالفرق مقيس لا موصوف',
          legacy.count === 0,
          `الصفّان فارغان الآن، و\`NOT (… = 'MANUAL')\` لا تطابق الفارغ. والناتج ${legacy.count}`,
        );

        throw new Rollback();
      },
      { timeout: 60_000 },
    );
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

main()
  .then(async () => {
    const failed = checks.filter((item) => !item.ok);
    console.log('\n>> فحص طابور التصنيف (على قاعدة حقيقية)\n');
    for (const item of checks) {
      console.log(`  ${item.ok ? '✓' : '✗'} ${item.name}`);
      if (!item.ok && item.detail) console.log(`      ${item.detail}`);
    }
    console.log(`\n${checks.length - failed.length}/${checks.length} فحصاً ناجحاً`);
    if (failed.length > 0) {
      console.log(`\n✗ ${failed.length} فحصاً فاشلاً\n`);
      process.exitCode = 1;
    } else {
      console.log('');
    }
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error('\n✗ تعذّر الفحص:', error instanceof Error ? error.message : error, '\n');
    await prisma.$disconnect();
    process.exit(1);
  });
