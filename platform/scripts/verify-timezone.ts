/**
 * فحص توقيت المنصة — اليوم يبدأ عند منتصف الليل في دمشق في كلّ شاشة.
 *
 *   npm run verify:timezone                                   # المنطق والشيفرة
 *   VERIFY_DATABASE_URL=postgresql://… npm run verify:timezone  # ومعها القاعدة
 *
 * الخطأ هنا لا يُرى إلا في ثلاث ساعات من الليل: منشورٌ في الواحدة فجراً يُحسب
 * على أمس، والأعداد كلّها معقولة. فتُفحص تلك الساعات بعينها، ويُفحص أنّ القاعدة
 * والخادم يقولان اليوم نفسه، وأنّ أحداً لا يحسب يوماً خارج الوحدة المشتركة.
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  dayKey,
  dayTimeKey,
  endOfDay,
  shiftDay,
  startOfDay,
  weekStart,
  weekdayHour,
} from '../src/lib/domain/time-zone';
import { formatDate, formatDateTime } from '../src/lib/utils';
import { resolveDateRange } from '../src/lib/validation/common';

const checks: { name: string; ok: boolean; detail?: string }[] = [];
const check = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });
const at = (iso: string) => new Date(iso);

// ══════════════ ١. حدود اليوم ══════════════

check(
  'اليوم من منتصف ليل دمشق إلى آخر لحظةٍ قبل التالي',
  startOfDay('2026-10-21').toISOString() === '2026-10-20T21:00:00.000Z' &&
    endOfDay('2026-10-21').toISOString() === '2026-10-21T20:59:59.999Z',
);
check(
  'الواحدة فجراً من يومها لا من أمس',
  dayKey(at('2026-10-20T22:00:00Z')) === '2026-10-21' && dayTimeKey(at('2026-10-20T22:00:00Z')) === '2026-10-21 01:00',
);
check('ومنتصف الليل نفسه ساعته صفر لا أربعٌ وعشرون', dayTimeKey(at('2026-10-20T21:00:00Z')) === '2026-10-21 00:00');
check(
  'ويوم الأسبوع وساعته كذلك',
  JSON.stringify(weekdayHour(at('2026-10-17T22:00:00Z'))) === JSON.stringify({ weekday: 0, hour: 1 }),
);
check('والأسبوع من الأحد', weekStart('2026-10-21') === '2026-10-18' && weekStart('2026-10-18') === '2026-10-18');
check('والأيام تعبر الشهر والسنة', shiftDay('2026-12-31', 1) === '2027-01-01' && shiftDay('2028-03-01', -1) === '2028-02-29');
check('والتاريخ المشوَّه لا يصير يوماً', Number.isNaN(startOfDay('غداً').getTime()) && Number.isNaN(endOfDay('2026-1-1').getTime()));

/*
 * التبديل القديم: كلّ يومٍ من ٢٠١٠ إلى ٢٠٢٧ يبدأ حيث انتهى سابقه بلا فجوة
 * ولا تداخل، وطوله ٢٣ أو ٢٤ أو ٢٥ ساعة.
 */
let broken = '';
const lengths = new Set<number>();
for (let day = '2010-01-01'; day < '2028-01-01' && !broken; day = shiftDay(day, 1)) {
  const start = startOfDay(day);
  const end = endOfDay(day);
  lengths.add((end.getTime() + 1 - start.getTime()) / 3_600_000);
  if (
    dayKey(start) !== day ||
    dayKey(end) !== day ||
    dayKey(new Date(start.getTime() - 1)) !== shiftDay(day, -1) ||
    startOfDay(shiftDay(day, 1)).getTime() !== end.getTime() + 1
  ) {
    broken = day;
  }
}
check('أيام ثماني عشرة سنة متّصلة، ومعها أيام التوقيت الصيفي القديم', !broken, broken || undefined);
check('وفيها يومٌ أقصر ويومٌ أطول', lengths.size === 3 && lengths.has(23) && lengths.has(25), [...lengths].join('، '));

// ══════════════ ٢. الفلتر والعرض ══════════════

const custom = resolveDateRange({ range: 'custom', from: '2026-10-21', to: '2026-10-21' });
check(
  'فلترُ يومٍ واحد يشمله كلّه بتوقيت دمشق',
  custom.from?.toISOString() === '2026-10-20T21:00:00.000Z' && custom.to?.toISOString() === '2026-10-21T20:59:59.999Z',
);
const today = resolveDateRange({ range: 'today' });
check('و«اليوم» يبدأ من منتصف ليل دمشق', today.from?.getTime() === startOfDay(dayKey(new Date())).getTime());
const stamped = resolveDateRange({ range: 'custom', from: '2026-10-20T22:00:00.000Z', to: '2026-10-20T22:00:00.000Z' });
check(
  'والنهاية المكتوبة بساعتها يومُها كلّه',
  stamped.from?.toISOString() === '2026-10-20T22:00:00.000Z' && stamped.to?.toISOString() === '2026-10-21T20:59:59.999Z',
);
check('والمدى المفتوح يبقى مفتوحاً', resolveDateRange({ range: 'custom', from: '2026-10-21' }).to === null);

// الثانية والنصف فجراً في دمشق — وغرينتش، وهو توقيت الخادم، ما زالت في العشرين
const night = at('2026-10-20T23:30:00Z');
check('والتاريخ المكتوب على البطاقة هو يوم الفلتر', [formatDate(night), formatDateTime(night)].every((text) => /21|٢١/.test(text)), formatDateTime(night));
check('ومفتاح اليوم في الرسوم يُكتب بيومه', /21|٢١/.test(formatDate('2026-10-21')));

// ══════════════ ٣. الشيفرة ══════════════

const root = process.cwd();
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'generated' ? [] : files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
/*
 * من يقرأ اليوم بغرينتش عن قصد: حسابُ أيامٍ مكتوبة لا لحظات، وما يُرسل إلى
 * المشغّل بأيام غرينتش، وخليّةُ تاريخٍ في ملف Excel.
 */
const ALLOWED = new Set([
  'src/lib/domain/time-zone.ts',
  'src/lib/extraction/chunks.ts',
  'src/lib/extraction/backfill.ts',
  'src/lib/apify/inputs.ts',
  'src/lib/accounts/import.ts',
]);
const strays = files(join(root, 'src')).filter((path) => {
  if (ALLOWED.has(relative(root, path))) return false;
  const code = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
  if (/toISOString\(\)\.slice\(0, 1[06]\)|\.setHours\(|\.get(UTC)?(Day|Hours)\(|timeZone: 'UTC'|DATE\(p\./.test(code)) return true;
  // منسِّقٌ بلا منطقة يكتب بتوقيت الجهاز
  return [...code.matchAll(/new Intl\.DateTimeFormat\(([\s\S]*?)\)/g)].some(([, options]) => !/timeZone/.test(options ?? ''));
});
check('لا موضع يحسب يوماً أو ساعةً خارج الوحدة المشتركة', strays.length === 0, strays.map((path) => relative(root, path)).join('، '));

// ══════════════ ٤. القاعدة ══════════════

async function database() {
  const url = process.env.VERIFY_DATABASE_URL;
  if (!url) {
    console.log('  (بلا VERIFY_DATABASE_URL — تُركت فحوص القاعدة)');
    return;
  }
  process.env.DATABASE_URL = url;
  process.env.SESSION_SECRET ??= randomBytes(32).toString('hex');

  const { prisma } = await import('../src/lib/db');
  const { Prisma } = await import('../src/generated/prisma');
  const { POST_DAY } = await import('../src/lib/queries/post-day');
  const { getOverviewStats, getTimeseries } = await import('../src/lib/queries/stats');
  const { runTool } = await import('../src/lib/assistant/tools');
  const { affectedDays, refreshAccountStats, refreshPlatformStats } = await import('../src/lib/stats');
  const { postFiltersSchema } = await import('../src/lib/validation/posts');

  const tag = `vt${randomBytes(4).toString('hex')}`;
  const platform = await prisma.platform.create({ data: { code: tag, name: tag } });
  try {
    const account = await prisma.account.create({
      data: { name: tag, url: `https://time.test/${tag}`, platformId: platform.id, followersCount: 200 },
    });
    // حدودُ يومين، وليلةٌ من صيفٍ قديم وليلةٌ من شتائه
    const moments = [
      startOfDay('2031-03-10'),
      at('2031-03-09T23:30:00Z'),
      endOfDay('2031-03-10'),
      startOfDay('2031-03-11'),
      at('2021-07-01T21:30:00Z'),
      at('2021-01-01T21:30:00Z'),
      at('2021-01-01T22:30:00Z'),
    ];
    await prisma.post.createMany({
      data: moments.map((publishedAt, index) => ({
        accountId: account.id,
        platformId: platform.id,
        dedupeKey: `${tag}-${index}`,
        text: `منشور ${index}`,
        publishedAt,
        likes: 10,
        engagementTotal: 10,
        sentiment: index % 2 ? ('NEGATIVE' as const) : ('POSITIVE' as const),
      })),
    });

    const rows = await prisma.$queryRaw<{ at: Date; day: string }[]>(
      Prisma.sql`SELECT p."publishedAt" AS "at", ${POST_DAY} AS "day" FROM "posts" p WHERE p."accountId" = ${account.id}`,
    );
    check(
      'القاعدة والخادم يقولان اليوم نفسه، والقديم منه كذلك',
      rows.length === moments.length && rows.every((row) => row.day === dayKey(row.at)),
      rows.filter((row) => row.day !== dayKey(row.at)).map((row) => `${row.at.toISOString()} ← ${row.day}`).join('، '),
    );

    const scope = [account.id];
    const filters = postFiltersSchema.parse({ range: 'custom', from: '2031-03-10', to: '2031-03-10' });
    const [overview, series] = await Promise.all([getOverviewStats(filters, scope), getTimeseries(filters, scope)]);
    check('بطاقات اللوحة تعدّ يوم دمشق', overview.totalPosts === 3, String(overview.totalPosts));
    check('والرسم الزمني نقطةٌ واحدة بيومها', series.length === 1 && series[0]?.date === '2031-03-10' && series[0].posts === 3);

    const tool = (await runTool(
      'get_stats',
      { from: '2031-03-10', to: '2031-03-10', groupBy: 'day' },
      { scope, userId: tag },
    )) as { posts: number; from: string; to: string; byDay: { day: string; posts: number }[] };
    check(
      'والمساعد يقول العدد نفسه لليوم نفسه',
      tool.posts === 3 && tool.from === '2031-03-10' && tool.to === '2031-03-10' && JSON.stringify(tool.byDay.map((d) => [d.day, d.posts])) === '[["2031-03-10",3]]',
      JSON.stringify(tool),
    );

    /*
     * الترحيل يعيد حساب الجدولين مرّةً واحدة، وما بعده تكتبه الشيفرة. فلو
     * اختلفا لبقي في الجدول تعريفان لليوم — وهو ما كُتب الترحيل ليمنعه.
     */
    const days = affectedDays(moments);
    await refreshAccountStats(account.id, days);
    await refreshPlatformStats(platform.id, days);
    const stored = async () => ({
      accounts: await prisma.dailyAccountStat.findMany({ where: { accountId: account.id }, orderBy: { date: 'asc' }, omit: { id: true, createdAt: true, updatedAt: true } }),
      platforms: await prisma.dailyPlatformStat.findMany({ where: { platformId: platform.id }, orderBy: { date: 'asc' }, omit: { id: true, createdAt: true, updatedAt: true } }),
    });
    const written = await stored();
    check(
      'والجدول اليومي بأيام دمشق',
      JSON.stringify(written.accounts.map((row) => [row.date.toISOString().slice(0, 10), row.postsCount])) ===
        JSON.stringify([['2021-01-01', 1], ['2021-01-02', 1], ['2021-07-02', 1], ['2031-03-10', 3], ['2031-03-11', 1]]),
      JSON.stringify(written.accounts.map((row) => [row.date.toISOString().slice(0, 10), row.postsCount])),
    );

    // الجدول كما كان بأيام غرينتش: يومٌ لا منشور فيه بتوقيت دمشق، وآخرُ ناقص، وعددُ متابعين من يومه
    await prisma.dailyAccountStat.deleteMany({ where: { accountId: account.id, date: at('2031-03-11T00:00:00Z') } });
    await prisma.dailyAccountStat.update({
      where: { accountId_date: { accountId: account.id, date: at('2031-03-10T00:00:00Z') } },
      data: { postsCount: 99, followersCount: 150 },
    });
    await prisma.dailyAccountStat.create({
      data: { accountId: account.id, date: at('2031-03-09T00:00:00Z'), postsCount: 1, engagementRate: 3, followersCount: 120 },
    });
    const sql = readFileSync(join(root, 'prisma/migrations/20261230090000_daily_stats_damascus/migration.sql'), 'utf8');
    await prisma.$executeRawUnsafe(`DO $migration$ BEGIN ${sql} END $migration$`);
    const migrated = await stored();
    const emptied = migrated.accounts.find((row) => row.date.toISOString().startsWith('2031-03-09'));
    const kept = migrated.accounts.find((row) => row.date.toISOString().startsWith('2031-03-10'));
    check(
      'والترحيل يكتب ما تكتبه الشيفرة حرفاً بحرف',
      JSON.stringify(migrated.platforms) === JSON.stringify(written.platforms) &&
        JSON.stringify(migrated.accounts.filter((row) => row !== emptied).map((row) => ({ ...row, followersCount: 200 }))) ===
          JSON.stringify(written.accounts),
      JSON.stringify(migrated.accounts),
    );
    check(
      'ويُبقي عدد المتابعين كما كان يومه، ويُصفّر يوماً خلا',
      kept?.followersCount === 150 && emptied?.followersCount === 120 && emptied.postsCount === 0 && emptied.engagementRate === 0,
    );
  } finally {
    await prisma.post.deleteMany({ where: { platformId: platform.id } });
    await prisma.account.deleteMany({ where: { platformId: platform.id } });
    await prisma.platform.delete({ where: { id: platform.id } });
    await prisma.$disconnect();
  }
}

database()
  .then(() => {
    console.log('\n>> فحص توقيت المنصة\n');
    let failed = 0;
    for (const c of checks) {
      console.log(`  ${c.ok ? '✓' : '✗'} ${c.name}${!c.ok && c.detail ? `\n      ${c.detail}` : ''}`);
      if (!c.ok) failed += 1;
    }
    if (failed > 0) {
      console.error(`\n✗ ${failed} من ${checks.length} فحصاً فشل.\n`);
      process.exit(1);
    }
    console.log(`\n✓ سليم: ${checks.length} فحصاً كلها تمرّ.\n`);
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
