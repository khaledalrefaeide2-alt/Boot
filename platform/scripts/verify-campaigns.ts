/**
 * فحص الحملات الإعلامية — على قاعدة حقيقية.
 *
 * ما يُفحص هنا وعود الوحدة: أن الطرق الأربع تربط ولا تكرّر، وأن المستبعد لا
 * يعود وحده، وأن الأرقام أرقام المنشورات المعتمدة مرّةً واحدة، وأن التقرير
 * المعتمد لا يتغيّر، وأن من ضاق نطاقه لا يرى غيره.
 *
 * يُقرأ `VERIFY_DATABASE_URL` وحده لا `DATABASE_URL`، ويُحذف ما يُكتب في آخره.
 * ولا يُطلب استخراجٌ ولا نموذج: ما يدفع مالاً لا يُختبر هنا.
 */
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { buildSearchText } from '../src/lib/analysis/text';
import {
  changePercent, clampRange, kpiProgress, overallProgress, previousRange, reportPeriod, EMPTY_TOTALS, type KpiInput,
} from '../src/lib/domain/campaigns';
import { linkKeyOf, parsePostLink, splitLinks } from '../src/lib/domain/post-link';

const url = process.env.VERIFY_DATABASE_URL;
if (!url) {
  console.error('\n✗ هذا الفحص يحتاج قاعدة اختبار: VERIFY_DATABASE_URL="postgresql://…/db_test"\n');
  process.exit(1);
}
process.env.DATABASE_URL = url;
process.env.SESSION_SECRET ??= randomBytes(32).toString('hex');

const checks: { name: string; ok: boolean; detail?: string }[] = [];
const check = (name: string, ok: boolean, detail?: unknown) =>
  checks.push({ name, ok, detail: detail === undefined ? undefined : typeof detail === 'string' ? detail : JSON.stringify(detail) });
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
/** نجح أم رُفض، وبأيّ رسالة */
const attempt = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => (error instanceof Error ? error.message : String(error)));

async function main() {
  const { prisma } = await import('../src/lib/db');
  const { matchPost } = await import('../src/lib/campaigns/match');
  const { scanCampaign, linkPosts, decideLinks, sweepCampaignMatching } = await import('../src/lib/campaigns/linking');
  const { resolveLinks, submitLinks, assignUrlAccount, rejectUrls, settleCampaignRun } = await import('../src/lib/campaigns/urls');
  const { parseLinksWorkbook, buildLinksTemplate } = await import('../src/lib/campaigns/import');
  const { createCampaign, updateCampaign, getCampaignDetail, listCampaigns } = await import('../src/lib/campaigns/service');
  const { requireCampaign, requireEditableCampaign } = await import('../src/lib/campaigns/access');
  const { getCampaignTotals, getCombinedTotals, getCampaignBreakdown, getCampaignTopPosts } = await import('../src/lib/campaigns/stats');
  const reports = await import('../src/lib/campaigns/report/service');
  const { nextRun, completedAnchor, runDueSchedules } = await import('../src/lib/campaigns/report/schedule');
  const { renderReportPdf, renderReportSvg } = await import('../src/lib/campaigns/report/render');
  const { buildReportWord } = await import('../src/lib/campaigns/report/word');
  const { buildReportExcel } = await import('../src/lib/campaigns/report/excel');
  const { campaignSchema, listCampaignsSchema } = await import('../src/lib/validation/campaigns');
  const { can, PERMISSIONS } = await import('../src/lib/auth/rbac');

  const tag = `vc${randomBytes(4).toString('hex')}`;

  // ── الروابط والفترات: حسابٌ بلا قاعدة ──
  check('رابط إكس وتويتر مفتاحٌ واحد', linkKeyOf('https://twitter.com/a/status/1234567890123456789?s=20') === linkKeyOf('https://x.com/b/status/1234567890123456789'));
  check('وما ليس رابطاً لا يُقبل', ['javascript:alert(1)', 'نصّ عادي', 'https://u:p@x.com/a/status/1'].every((value) => parsePostLink(value) === null));
  check('واللصق يُقسم بالأسطر والفواصل وترقيم القوائم', splitLinks('1. https://x.com/a/status/1\n- https://x.com/a/status/2, https://x.com/a/status/3').length === 3);
  const window = { from: '2026-03-05', to: '2026-04-20' };
  check('والتقرير لا يخرج عن فترة الحملة', JSON.stringify(reportPeriod('MONTHLY', '2026-03-10', window)) === '{"from":"2026-03-05","to":"2026-03-31"}', reportPeriod('MONTHLY', '2026-03-10', window));
  check('والختامي الحملة كلّها', JSON.stringify(reportPeriod('FINAL', '2026-03-10', window)) === JSON.stringify(window));
  check('وما خارجها لا فترة له', clampRange({ from: '2026-01-01', to: '2026-02-01' }, window) === null);
  check('والفترة السابقة بطولها', JSON.stringify(previousRange({ from: '2026-03-08', to: '2026-03-14' })) === '{"from":"2026-03-01","to":"2026-03-07"}');
  check('ونسبة التغيّر من صفر لا تُخترع', changePercent(0, 5) === null && changePercent(null, 5) === null && changePercent(10, 15) === 50);
  const kpi = (metric: KpiInput['metric'], target: number, manualValue: number | null = null): KpiInput =>
    ({ id: metric, metric, label: metric, unit: null, target, manualValue, manualSource: null, manualAt: null });
  check('ومؤشرٌ بلا قيمة لا نسبة له، ولا يخفض النسبة العامة',
    kpiProgress(kpi('REACH', 100), EMPTY_TOTALS).percent === null && overallProgress([{ percent: 50 }, { percent: null }, { percent: 300 }]) === 75,
    overallProgress([{ percent: 50 }, { percent: null }, { percent: 300 }]));

  // ── المطابقة ──
  const rule = (patch: Record<string, unknown>) =>
    ({ id: 'r', name: 'ق', allTerms: [], anyTerms: [], hashtags: [], hashtagsAll: false, excludeTerms: [], autoApprove: true, ...patch }) as never;
  const post = (text: string, hashtags: string[] = []) => ({ text, hashtags }) as never;
  check('اختلاف الكتابة يُطابق: همزة وتاء مربوطة وتشكيل', matchPost(post('إعادةُ تأهيلِ المدرسه'), [rule({ allTerms: ['اعاده تأهيل المدرسة'] })]) !== null);
  check('والوسم تامّ لا جزء منه', matchPost(post('x', ['دمشق_اليوم']), [rule({ hashtags: ['دمشق'] })]) === null && matchPost(post('x', ['دمشق']), [rule({ hashtags: ['دمشق'] })]) !== null);
  check('«و» تلزم الكلّ و«أو» تكفي واحدة',
    matchPost(post('افتتاح الجسر'), [rule({ allTerms: ['الجسر', 'النفق'] })]) === null && matchPost(post('افتتاح الجسر'), [rule({ anyTerms: ['الجسر', 'النفق'] })]) !== null);
  check('والمستبعدة تمنع', matchPost(post('افتتاح الجسر القديم'), [rule({ anyTerms: ['الجسر'], excludeTerms: ['القديم'] })]) === null);
  check('وكلّ الوسوم حين تُطلب معاً', matchPost(post('x', ['أ1']), [rule({ hashtags: ['أ1', 'ب2'], hashtagsAll: true })]) === null);
  check('والكلمة المفردة ليست دقيقة، والعبارة والوسم دقيقان',
    matchPost(post('الجسر الجديد'), [rule({ anyTerms: ['الجسر'] })])?.precise === false && matchPost(post('الجسر الجديد'), [rule({ anyTerms: ['الجسر الجديد'] })])?.precise === true);
  check('وسبب المطابقة مكتوب', /القواعد|قاعدة «ق»: .*الجسر/.test(matchPost(post('الجسر'), [rule({ anyTerms: ['الجسر'] })])?.reason ?? ''));

  // ── البيانات ──
  const createdPlatforms: string[] = [];
  const platform = async (code: string, name: string) => {
    const existing = await prisma.platform.findUnique({ where: { code } });
    if (existing) return existing;
    const created = await prisma.platform.create({ data: { code, name } });
    createdPlatforms.push(created.id);
    return created;
  };
  const [facebook, x] = [await platform('facebook', 'فيسبوك'), await platform('x', 'إكس')];
  const users = await Promise.all((['OWNER', 'VIEWER'] as const).map((role) =>
    prisma.user.create({ data: { email: `${tag}-${role}@verify.test`, name: `${tag} ${role}`, passwordHash: 'x', role } })));
  const [owner, viewer] = [users[0]!, users[1]!];

  try {
    const account = (name: string, target: { id: string }, link: string) =>
      prisma.account.create({ data: { name: `${tag}-${name}`, username: `${tag}${name}`, url: link, platformId: target.id, status: 'ACTIVE' } });
    const [mine, other] = await Promise.all([
      account('mine', facebook, `https://www.facebook.com/${tag}mine`), account('other', x, `https://x.com/${tag}other`),
    ]);

    let serial = 0;
    const row = (text: string, options: { hashtags?: string[]; other?: boolean; isHidden?: boolean; url?: string | null; at?: string; likes?: number; views?: number } = {}) => {
      serial += 1;
      const hashtags = options.hashtags ?? [];
      const likes = options.likes ?? 10;
      return {
        accountId: options.other ? other.id : mine.id, platformId: options.other ? x.id : facebook.id,
        dedupeKey: `${tag}-${serial}`, text, hashtags, searchText: buildSearchText({ text, hashtags }), isHidden: options.isHidden ?? false,
        url: options.url === undefined ? `https://www.facebook.com/${tag}mine/posts/90000000000${String(serial).padStart(4, '0')}` : options.url,
        publishedAt: new Date(options.at ?? '2026-03-10T10:00:00Z'), likes, engagementTotal: likes, views: options.views ?? 0,
      };
    };
    const word = `جسر${tag}`;
    await prisma.post.createMany({
      data: [
        row(`افتتاح ${word} في دمشق اليوم بحضور رسمي`, { hashtags: [`وسم_${tag}`], likes: 100, views: 1000 }),
        row(`افتتاح ${word} في دمشق اليوم بحضور رسمي`, { other: true, url: `https://x.com/${tag}other/status/1900000000000000001`, likes: 50 }),
        row(`صور من ${word}`, { at: '2026-03-20T10:00:00Z', likes: 7, views: 0 }),
        row(`${word} مستبعد الكلمة`),
        row(`${word} قبل الحملة`, { at: '2026-01-01T10:00:00Z' }),
        row(`${word} مخفي`, { isHidden: true }),
        // 21:30 غرينتش يوم 31 آذار = 00:30 من 1 نيسان بدمشق: خارج حملةٍ تنتهي 31 آذار
        row(`${word} بعد منتصف ليل دمشق`, { at: '2026-03-31T21:30:00Z' }),
        row(`لا علاقة له ${tag}`, { at: '2026-03-12T10:00:00Z', likes: 3 }),
      ],
    });
    const posts = await prisma.post.findMany({ where: { dedupeKey: { startsWith: `${tag}-` } }, orderBy: { createdAt: 'asc' } });
    const p = (index: number) => posts.find((item) => item.dedupeKey === `${tag}-${index}`)!;

    // ── أ) التلقائي ──
    const input = (patch: Record<string, unknown> = {}) => campaignSchema.parse({
      name: `حملة ${tag}`, status: 'ACTIVE', startDate: '2026-03-01', endDate: '2026-03-31', department: `جهة ${tag}`,
      objectives: '- هدف أول\n- هدف ثانٍ', accounts: [{ accountId: mine.id, role: 'OFFICIAL' }, { accountId: other.id, role: 'PARTNER' }],
      rules: [
        { name: 'الوسم', hashtags: [`#وسم_${tag}`], autoApprove: true },
        { name: 'الكلمة', anyTerms: [word], excludeTerms: ['مستبعد'], autoApprove: true },
      ],
      kpis: [{ metric: 'POSTS', label: 'المنشورات', target: 4 }, { metric: 'REACH', label: 'الوصول', target: 1000 }],
      ...patch,
    });
    const { id, scan } = await createCampaign(input(), null, owner.id);
    const status = async () => Object.fromEntries((await prisma.campaignPost.findMany({ where: { campaignId: id }, include: { post: { select: { dedupeKey: true } } } }))
      .map((link) => [link.post.dedupeKey.split('-')[1], link.status]));
    check('التلقائي يفحص الموجود عند الإنشاء: الدقيق يُعتمد وما سواه يُراجع', scan.approved === 1 && scan.pending === 2, scan);
    check('ولا يأخذ المستبعد ولا المخفي ولا ما خارج الفترة بتوقيت دمشق', JSON.stringify(await status()) === '{"1":"APPROVED","2":"PENDING","3":"PENDING"}', await status());
    const auto = await prisma.campaignPost.findFirstOrThrow({ where: { campaignId: id, postId: p(1).id } });
    check('ويُحفظ أسلوبه وسببه ووقته، بلا إنسانٍ معتمِد', auto.method === 'AUTO' && /الوسم/.test(auto.reason ?? '') && auto.linkedAt !== null && auto.decidedById === null, auto);
    await scanCampaign(id, { full: true });
    check('والفحص ثانيةً لا يكرّر', Object.keys(await status()).length === 3);

    await decideLinks({ campaignId: id, postIds: [p(3).id], status: 'EXCLUDED', scope: null, actorId: owner.id });
    await scanCampaign(id, { full: true });
    check('والمستبعد لا يعيده الفحص', (await status())['3'] === 'EXCLUDED');
    const denied = await linkPosts({ campaignId: id, postIds: [p(3).id], method: 'MANUAL', scope: null, actorId: owner.id });
    check('ولا الإضافة اليدوية بلا موافقة صريحة', denied.excluded.length === 1 && denied.linked === 0 && (await status())['3'] === 'EXCLUDED', denied);
    await linkPosts({ campaignId: id, postIds: [p(3).id], method: 'MANUAL', scope: null, actorId: owner.id, restoreExcluded: true });
    const restored = await prisma.campaignPost.findFirstOrThrow({ where: { campaignId: id, postId: p(3).id } });
    check('ويعود بها، ويُسجّل من أعاده', restored.status === 'APPROVED' && restored.decidedById === owner.id, restored);

    const late = await prisma.post.create({ data: row(`جديد #وسم_${tag}`, { hashtags: [`وسم_${tag}`], at: '2026-03-15T09:00:00Z', likes: 5 }) });
    await prisma.campaign.update({ where: { id }, data: { endDate: new Date('2099-01-01') } });
    await sweepCampaignMatching();
    check('والمستخرَج لاحقاً تربطه دورة العامل', (await prisma.campaignPost.count({ where: { campaignId: id, postId: late.id, status: 'APPROVED' } })) === 1);
    await prisma.campaign.update({ where: { id }, data: { endDate: new Date('2026-03-31') } });

    // ── ب) اليدوي ──
    const manual = await linkPosts({ campaignId: id, postIds: [p(8).id, p(8).id, p(1).id, p(2).id, p(6).id], method: 'MANUAL', scope: null, actorId: owner.id });
    check('اليدوي: يضيف ويعتمد المقترح ويعدّ المرتبط ولا يربط المخفي', manual.linked === 1 && manual.approved === 1 && manual.already === 1 && manual.notFound === 1, manual);
    check('ولا رابطان لمنشورٍ في حملة', (await prisma.campaignPost.groupBy({ by: ['postId'], where: { campaignId: id }, having: { postId: { _count: { gt: 1 } } } })).length === 0);
    await decideLinks({ campaignId: id, postIds: [p(8).id], status: 'EXCLUDED', scope: null, actorId: owner.id });
    check('وفكّ الربط لا يحذف المنشور', (await prisma.post.count({ where: { id: p(8).id } })) === 1);

    // ── ج) الروابط ──
    const lines = [
      p(1).url!, `https://m.facebook.com/${tag}mine/posts/90000000000${'0001'}?ref=share`, `https://x.com/${tag}other/status/1900000000000000001`,
      p(4).url!, 'ليس رابطاً', `https://x.com/${tag}other/status/1950000000000000000`, 'https://www.facebook.com/someoneelse/posts/77777777777777', p(8).url!,
    ].map((value, index) => ({ line: index + 1, value }));
    const preview = await resolveLinks(id, null, lines);
    check('الروابط: كلّ سطرٍ بحاله', preview.map((item) => item.state).join() === 'linked,duplicate,linked,ready,invalid,missing,needs_account,excluded', preview.map((item) => item.state));
    check('والمعاينة لا تكتب شيئاً', (await prisma.campaignUrl.count({ where: { campaignId: id } })) === 0 && (await status())['4'] === undefined);
    const submitted = await submitLinks({ campaignId: id, scope: null, actorId: owner.id, canExtract: false, inputs: lines, method: 'URL', extractMissing: true, restoreExcluded: false });
    check('والتنفيذ يربط الموجود ويطلب المفقود', submitted.links.linked === 1 && submitted.needsApproval === 1 && submitted.needsAccount === 1 && submitted.queued === 0, { ...submitted, rows: undefined });
    check('ومن لا يملك الاستخراج ينتظر طلبُه الموافقة', (await prisma.campaignUrl.count({ where: { campaignId: id, status: 'NEEDS_APPROVAL', approvedById: null } })) === 1);
    check('وطريقة الربط محفوظة', (await prisma.campaignPost.findFirstOrThrow({ where: { campaignId: id, postId: p(4).id } })).method === 'URL');
    check('والطلب لا يُكرّر', (await resolveLinks(id, null, [lines[5]!]))[0]?.state === 'requested');
    const orphan = await prisma.campaignUrl.findFirstOrThrow({ where: { campaignId: id, status: 'NEEDS_ACCOUNT' } });
    check('والحساب المختار من منصة الرابط نفسها', !(await assignUrlAccount(id, orphan.id, other.id, null)) && (await assignUrlAccount(id, orphan.id, mine.id, null)));
    check('والمرفوض يخرج من الانتظار', (await rejectUrls(id, [orphan.id], null)) === 1);

    // نهاية استخراجٍ: ما عاد يُربط، وما لم يعد يُقال
    const request = await prisma.campaignUrl.findFirstOrThrow({ where: { campaignId: id, status: 'NEEDS_APPROVAL' } });
    const run = await prisma.extractionRun.create({ data: { accountId: other.id, actorId: 'verify', trigger: 'MANUAL', status: 'SUCCEEDED', postUrls: [request.url] } });
    await prisma.campaignUrl.update({ where: { id: request.id }, data: { status: 'EXTRACTING', runId: run.id } });
    const fetchedUrl = `https://twitter.com/${tag}other/status/1950000000000000000`;
    // مسار الحفظ يكتب المفتاح مع المنشور
    const fetched = await prisma.post.create({ data: { ...row('منشور استُخرج برابطه', { other: true, url: fetchedUrl, at: '2026-03-25T10:00:00Z', likes: 1 }), linkKey: linkKeyOf(fetchedUrl) } });
    await settleCampaignRun(run.id);
    check('والمستخرَج برابطه يُربط بعد انتهائه', (await prisma.campaignPost.count({ where: { campaignId: id, postId: fetched.id, status: 'APPROVED', method: 'URL' } })) === 1);
    check('وطالبُه يُشعَر', (await prisma.notification.count({ where: { userId: owner.id, type: 'CAMPAIGN' } })) > 0);

    // ── د) Excel ──
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('ورقة');
    sheet.addRow(['ملاحظة', 'الرابط']);
    for (const value of [p(5).url!, p(5).url!, 'خطأ', p(1).url!]) sheet.addRow(['', value]);
    const parsed = await parseLinksWorkbook((await workbook.xlsx.writeBuffer()) as ArrayBuffer);
    check('Excel: يجد عمود الرابط أينما كان، وأرقام الأسطر أرقام الملف', parsed.length === 4 && parsed[0]?.line === 2, parsed);
    const excel = await submitLinks({ campaignId: id, scope: null, actorId: owner.id, canExtract: false, inputs: parsed, method: 'EXCEL', extractMissing: false, restoreExcluded: false });
    check('ونتيجته بالعدد: مربوط ومكرر وغير صالح وموجود', excel.links.linked === 1 && excel.duplicates === 1 && excel.invalid === 1 && excel.already === 1, { ...excel, rows: undefined });
    check('وملفٌّ ليس Excel يُرفض برسالة', /تعذّرت قراءة الملف/.test((await attempt(parseLinksWorkbook(new TextEncoder().encode('not a zip').buffer as ArrayBuffer))) ?? ''));
    const template = await buildLinksTemplate();
    check('والقالب الجاهز بلا أمثلةٍ تُطلب', /لا روابط في الملف/.test((await attempt(parseLinksWorkbook(new Uint8Array(template).buffer as ArrayBuffer))) ?? ''), await attempt(parseLinksWorkbook(new Uint8Array(template).buffer as ArrayBuffer)));

    // ── الأرقام ──
    // المعتمد: 1،2،3،4،5 والمتأخر والمستخرَج = 7. و1 و2 مادةٌ واحدة
    const totals = await getCampaignTotals(id, { scope: null });
    check('المنشورات والمواد الأصلية', totals.posts === 7 && totals.originals === 6, totals);
    check('والتفاعل مجموعُ المعتمد وحده', totals.engagement === 100 + 50 + 7 + 10 + 10 + 5 + 1, totals.engagement);
    check('والمشاهدات غير المعلنة خارج المجموع لا صفرٌ فيه', totals.views === 1000 && totals.viewsReported === 1, { views: totals.views, reported: totals.viewsReported });
    const silent = await getCampaignTotals(id, { scope: null, accountIds: [other.id] } as never);
    check('وما لم يعلن شيئاً «غير متاح»', silent.views === null, silent);
    const breakdown = await getCampaignBreakdown(id, { scope: null });
    check('ومجموع المنصات والحسابات والأيام هو الإجمالي',
      [breakdown.byPlatform, breakdown.byAccount, breakdown.series].every((rows) => (rows as { posts: number }[]).reduce((sum, item) => sum + item.posts, 0) === 7));
    const days = new Map(breakdown.series.map((point) => [point.date, point]));
    check('ويومٌ لم تُعلَن مشاهداته فارغٌ لا صفر', days.get('2026-03-20')?.views === null && days.get('2026-03-10')?.views === 1000, breakdown.series.filter((point) => point.posts > 0));
    const ranged = await getCampaignTotals(id, { scope: null, range: { from: '2026-03-20', to: '2026-03-25' } });
    check('والفترة تضيّق', ranged.posts === 2, ranged.posts);
    check('وأفضل المنشورات بالترتيب', (await getCampaignTopPosts(id, { scope: null }, 2)).map((item) => item.id).join() === [p(1).id, p(2).id].join());

    const twin = await createCampaign(input({ name: `توأم ${tag}`, rules: [], kpis: [] }), null, owner.id);
    await linkPosts({ campaignId: twin.id, postIds: [p(1).id], method: 'MANUAL', scope: null, actorId: owner.id });
    const combined = await getCombinedTotals([id, twin.id], null);
    check('والمنشور في حملتين يُعدّ مرّةً في المجموع العام', combined.posts === 7 && combined.shared === 1 && combined.engagement === totals.engagement, combined);
    check('والاسم لا يتكرّر', /بهذا الاسم/.test((await attempt(createCampaign(input(), null, owner.id))) ?? ''));

    // ── النطاق والصلاحيات ──
    const scope = [other.id];
    const loaded = await requireCampaign(id, scope as never, viewer.id);
    const partial = await getCampaignDetail(loaded, scope as never);
    check('المقيَّد يرى حساباته وحدها، بلا نسبة تحقّق', partial.partial && !partial.editable && partial.accounts.every((item) => item.id === other.id) && partial.percent === null && partial.counts.approved === 2, { accounts: partial.accounts.length, counts: partial.counts });
    check('ولا يعدّل الحملة', /خارج نطاقك/.test((await attempt(requireEditableCampaign(id, scope as never, viewer.id))) ?? ''));
    check('ولا يربط منشور غيره', (await linkPosts({ campaignId: id, postIds: [p(8).id], method: 'MANUAL', scope: scope as never, actorId: viewer.id })).notFound === 1);
    check('ولا يعرف من الرابط أن منشور غيره موجود', (await resolveLinks(id, scope as never, [{ line: 1, value: p(1).url! }]))[0]?.postId === null);
    check('ومن لا حساب له فيها لا يراها', /غير موجودة/.test((await attempt(requireCampaign(id, [] as never, viewer.id))) ?? ''));
    check('ولا في القائمة', (await listCampaigns(listCampaignsSchema.parse({ q: tag }), [] as never, viewer.id)).campaigns.length === 0);
    const listed = await listCampaigns(listCampaignsSchema.parse({ department: `جهة ${tag}`, from: '2026-03-30', to: '2026-05-01' }), null, owner.id);
    check('والقائمة تُفلتر بالجهة وبالفترة المتقاطعة', listed.campaigns.length === 2 && listed.summary.active === 2, listed.summary);
    const holds = (role: string, permission: string) => can({ role, isActive: true } as never, permission as never);
    check('المشاهد يرى ولا يربط ولا يعتمد', holds('VIEWER', PERMISSIONS.CAMPAIGNS_VIEW) && ![PERMISSIONS.CAMPAIGNS_LINK, PERMISSIONS.CAMPAIGNS_MANAGE, PERMISSIONS.CAMPAIGNS_REPORTS_APPROVE].some((permission) => holds('VIEWER', permission)));

    // ── التعديل ──
    const campaign = await requireEditableCampaign(id, null, owner.id);
    const existing = await getCampaignDetail(campaign, null);
    await updateCampaign(campaign, input({ kpis: existing.kpis.map((item) => ({ id: item.id, metric: item.metric, label: item.label, target: item.target })), rules: [{ name: 'الوسم فقط', hashtags: [`وسم_${tag}`], autoApprove: true }] }), null);
    check('والتعديل يُبقي ما قرّره إنسان', (await getCampaignTotals(id, { scope: null })).posts >= 6, (await getCampaignTotals(id, { scope: null })).posts);

    // ── التقارير ──
    const report = async (reportId: string) => reports.requireReport(id, reportId, null);
    const fresh = await requireCampaign(id, null, owner.id);
    const made = await reports.createReport({ campaign: fresh, scope: null, actorId: owner.id, input: { type: 'FINAL', platformIds: [], accountIds: [], title: null } as never });
    const before = reports.readSnapshot(await report(made.id));
    check('والتقرير بأرقام الحملة نفسها', before.totals.posts === (await getCampaignTotals(id, { scope: null })).posts && before.topPosts.length > 0, before.totals);
    await reports.applyAiNarrative(await report(made.id), { summary: 'نصّ من النموذج', notes: 'ملاحظة', recommendations: 'توصية' });
    check('ونصّ النموذج لا يُعتمد بلا مراجعة', /لم يُراجع/.test((await attempt(report(made.id).then((item) => reports.approveReport(item, owner.id)))) ?? ''));
    await reports.editReport(await report(made.id), { narrative: { summary: 'نصّ راجعه إنسان', notes: 'ملاحظة', recommendations: 'توصية' } });
    check('والمراجَع يبقى موسوماً بأصله', reports.readNarrative(await report(made.id)).summary.ai);
    await reports.approveReport(await report(made.id), owner.id);
    await prisma.post.update({ where: { id: p(1).id }, data: { likes: 9999, engagementTotal: 9999 } });
    check('والمعتمد لا تغيّره بياناتٌ جديدة', JSON.stringify(reports.readSnapshot(await report(made.id))) === JSON.stringify(before));
    check('ولا التحرير', /معتمد/.test((await attempt(report(made.id).then((item) => reports.editReport(item, { title: 'آخر' })))) ?? ''));
    check('ولا القاعدة نفسها: كتابةٌ مباشرة تُرفض', (await attempt(prisma.campaignReport.update({ where: { id: made.id }, data: { title: 'عبث' } }))) !== null);
    check('ولا حذفه', /معتمد/.test((await attempt(report(made.id).then((item) => reports.deleteDraft(item)))) ?? ''));
    const revision = await reports.reviseReport(await report(made.id), fresh, null, owner.id);
    const second = await report(revision.id);
    check('والنسخة الجديدة بأرقام اليوم، والسابقة باقية', second.revision === 2 && second.status === 'DRAFT' && (reports.readSnapshot(second).totals.engagement ?? 0) > (before.totals.engagement ?? 0) && (await report(made.id)).status === 'APPROVED');
    check('ولا نسختان مسودتان معاً', /مسودة قائمة/.test((await attempt(report(made.id).then((item) => reports.reviseReport(item, fresh, null, owner.id)))) ?? ''));
    check('ومن لا يرى حسابات التقرير لا يراه', /غير موجود/.test((await attempt(reports.requireReport(id, made.id, scope as never))) ?? ''));

    // ── التصدير ──
    const { view, snapshot } = await reports.loadReportView(await report(made.id));
    const [pdf, svg, docx, xlsx] = await Promise.all([renderReportPdf(view, snapshot), renderReportSvg(view, snapshot), buildReportWord(view, snapshot), buildReportExcel(view, snapshot)]);
    check('PDF بحجم A4 وخطٍّ عربي مضمَّن', Buffer.from(pdf.subarray(0, 5)).toString() === '%PDF-' && /FontFile|FontDescriptor/.test(Buffer.from(pdf).toString('latin1')) && pdf.length > 20_000, pdf.length);
    check('ومعاينةٌ بلا نصٍّ برمجي', svg.startsWith('<svg') && !/<script/i.test(svg));
    // محرّك الرسم يضع خلفية كلّ صفحةٍ فوق الأولى فتظهر بيضاء
    check('ولا خلفية صفحةٍ تغطّي أختها', !/^ {4}<path /m.test(svg));
    check('وWord ملفٌّ سليم', docx[0] === 0x50 && docx[1] === 0x4b && docx.length > 10_000, docx.length);
    const opened = new ExcelJS.Workbook();
    await opened.xlsx.load(new Uint8Array(xlsx).buffer as ArrayBuffer);
    check('وExcel بأوراقٍ من اليمين إلى اليسار', opened.worksheets.length >= 3 && opened.worksheets.every((item) => item.views[0]?.rightToLeft === true), opened.worksheets.map((item) => item.name));

    // ── الجدولة ──
    const weekly = { type: 'WEEKLY' as const, hour: 8, weekday: 0, monthDay: 1 };
    check('والموعد التالي بتوقيت دمشق', nextRun(weekly, new Date('2026-03-10T00:00:00Z')).toISOString() === '2026-03-15T05:00:00.000Z', nextRun(weekly, new Date('2026-03-10T00:00:00Z')).toISOString());
    check('والتقرير المجدول عن آخر فترةٍ اكتملت', completedAnchor('DAILY', '2026-03-01') === '2026-02-28' && completedAnchor('MONTHLY', '2026-03-15') === '2026-02-28');
    await prisma.campaignReportSchedule.create({ data: { campaignId: id, type: 'WEEKLY', isEnabled: true, hour: 8, weekday: 0, monthDay: 1, nextRunAt: new Date('2026-03-15T05:00:00Z'), createdById: owner.id } });
    const [first, again] = await Promise.all([runDueSchedules(new Date('2026-03-15T05:01:00Z')), runDueSchedules(new Date('2026-03-15T05:01:00Z'))]);
    const scheduled = await prisma.campaignReport.findMany({ where: { campaignId: id, type: 'WEEKLY' } });
    check('والجدولة تُنشئ مسودةً واحدة ولو عمل عاملان، ولا تعتمدها', first + again === 1 && scheduled.length === 1 && scheduled[0]!.status === 'DRAFT', { first, again, rows: scheduled.length });
    check('والإرسال الخارجي مُطفأ', (await prisma.campaignReportSchedule.findFirstOrThrow({ where: { campaignId: id } })).externalDelivery === false);
  } finally {
    const campaigns = (await prisma.campaign.findMany({ where: { name: { contains: tag } }, select: { id: true } })).map((item) => item.id);
    await prisma.campaign.deleteMany({ where: { id: { in: campaigns } } });
    const accounts = { account: { name: { startsWith: `${tag}-` } } };
    await prisma.post.deleteMany({ where: accounts });
    await prisma.extractionRun.deleteMany({ where: accounts });
    await prisma.account.deleteMany({ where: { name: { startsWith: `${tag}-` } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: `${tag}-` } } });
    await prisma.platform.deleteMany({ where: { id: { in: createdPlatforms } } });
    await prisma.$disconnect();
  }

  // ── المسارات ──
  const routes = readdirSync(join(process.cwd(), 'src/app/api/campaigns'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('route.ts')).map((file) => `src/app/api/campaigns/${file}`);
  const unguarded = routes.filter((file) => !/(readCampaign|writeCampaign|requirePermission|requireAnyPermission)\(/.test(read(file)));
  check(`كلّ مسارات الحملات محروسة (${routes.length})`, routes.length > 14 && unguarded.length === 0, unguarded);
  const writers = routes.filter((file) => /export async function (POST|PATCH|PUT|DELETE)/.test(read(file)) && !/audit\(/.test(read(file)));
  check('وكلّ كتابةٍ في سجلّ التدقيق', writers.length === 0, writers);
  const screens = readdirSync(join(process.cwd(), 'src/components/campaigns'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.tsx'));
  check('ولا مفتاح ولا متغيّر بيئة في الواجهة', screens.every((file) => !/process\.env|APIFY|OPENAI/.test(read(`src/components/campaigns/${file}`))));

  const failed = checks.filter((item) => !item.ok);
  for (const item of checks) console.log(`  ${item.ok ? '✓' : '✗'} ${item.name}${!item.ok && item.detail ? `\n      ${item.detail.slice(0, 600)}` : ''}`);
  console.log(failed.length ? `\n✗ ${failed.length} فحصاً فاشلاً\n` : `\n${checks.length}/${checks.length} فحصاً ناجحاً\n`);
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
