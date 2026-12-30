import 'server-only';
import { Prisma, type CampaignLinkMethod, type CampaignUrlStatus } from '@/generated/prisma';
import { prisma } from '@/lib/db';
import type { AccountScope } from '@/lib/auth/account-scope';
import { LINK_STATUS, URL_STATUS } from '@/lib/domain/campaigns';
import {
  accountHandles,
  handleKey,
  LINK_PLATFORM_LABELS,
  linkKeyOf,
  parsePostLink,
  xPublishedAt,
  type LinkPlatform,
  type PostLink,
} from '@/lib/domain/post-link';
import { dayKey, todayKey } from '@/lib/domain/time-zone';
import { refundQuota, reserveQuota } from '@/lib/rate-limit';
import { getCampaignUrlDailyCap } from '@/lib/settings';
import { notify } from '@/lib/notifications';
import { truncate } from '@/lib/utils';
import { linkPosts, type LinkResult } from './linking';

/**
 * إضافة المنشورات بروابطها.
 *
 * ★ الموجود يُربط مجّاناً، والمفقود يُستخرج بالنظام القائم نفسه.
 *
 *   لا مسار استخراجٍ ثانٍ هنا: كلّ رابطٍ مفقود يصير تشغيلةً عادية في السجلّ
 *   نفسه، بالطابور نفسه، على حسابٍ مرصود. وحين تنتهي تُسوَّى روابطها.
 *
 * ★ ولا يُرسل شيءٌ مدفوع بلا إذنين: صلاحية الاستخراج، وسقف اليوم.
 */

/** منشورات إكس تُسحب بيومها — وهذا أقصى ما يُسحب ليومٍ واحد */
export const X_DAY_ITEMS = 100;
const INSTAGRAM_BATCH = 20;
const OPEN: CampaignUrlStatus[] = ['NEEDS_ACCOUNT', 'NEEDS_APPROVAL', 'QUEUED'];

/** رمز المنصة عندنا وفي الرابط: `twitter` القديم هو `x` */
const linkPlatform = (code: string): string => (code === 'twitter' ? 'x' : code);

export type LinkRowState =
  | 'ready' | 'suggested' | 'linked' | 'excluded' | 'missing' | 'needs_account' | 'requested' | 'duplicate' | 'invalid';

export interface LinkRow {
  /** السطر في الملف أو في القائمة الملصوقة */
  line: number;
  input: string;
  url: string | null;
  linkKey: string | null;
  platform: LinkPlatform | null;
  state: LinkRowState;
  message: string;
  postId: string | null;
  text: string | null;
  accountId: string | null;
  accountName: string | null;
}

export interface LinkInput {
  line: number;
  value: string;
  /** حسابٌ اختاره المستخدم لرابطٍ لا يظهر صاحبه */
  accountId?: string | null;
}

/**
 * مفاتيح روابط ما سبق هذا العمود — على دفعات.
 *
 * تُستدعى قبل كلّ بحثٍ برابط: ما بقي بلا مفتاح يبدو «غير موجود»، فيُطلب
 * استخراجٌ مدفوع لمنشورٍ عندنا. والفارغ علامةُ «قُرئ ولا يُعرف».
 */
export async function ensureLinkKeys(): Promise<number> {
  let done = 0;
  for (;;) {
    const posts = await prisma.post.findMany({
      where: { linkKey: null, url: { not: null } },
      select: { id: true, url: true },
      take: 1000,
    });
    if (posts.length === 0) return done;
    const rows = posts.map((post) => Prisma.sql`(${post.id}, ${linkKeyOf(post.url) ?? ''})`);
    await prisma.$executeRaw`
      UPDATE "posts" AS p SET "linkKey" = v.key
      FROM (VALUES ${Prisma.join(rows)}) AS v(id, key) WHERE p."id" = v.id`;
    done += posts.length;
  }
}

/** المنشورات التي تقابل الروابط: بالمفتاح، أو بمعرّف المنصة نفسه */
async function postsByLinks(links: PostLink[]) {
  const byPlatform = new Map<string, string[]>();
  for (const link of links) {
    if (!link.platform || !link.id) continue;
    byPlatform.set(link.platform, [...(byPlatform.get(link.platform) ?? []), link.id]);
  }
  const posts = await prisma.post.findMany({
    where: {
      OR: [
        { linkKey: { in: links.map((link) => link.key) } },
        ...[...byPlatform].map(([code, ids]) => ({
          externalId: { in: ids },
          platform: { code: { in: code === 'x' ? ['x', 'twitter'] : [code] } },
        })),
      ],
    },
    select: {
      id: true, linkKey: true, externalId: true, text: true, isHidden: true, accountId: true,
      platform: { select: { code: true } },
      account: { select: { name: true } },
    },
  });
  return (link: PostLink) =>
    posts.find((post) => post.linkKey === link.key) ??
    posts.find((post) => link.id !== null && post.externalId === link.id && linkPlatform(post.platform.code) === link.platform);
}

/** يحكم على كلّ رابط ولا يكتب شيئاً — وعليه تقوم المعاينة والتنفيذ معاً */
export async function resolveLinks(campaignId: string, scope: AccountScope, inputs: LinkInput[]): Promise<LinkRow[]> {
  await ensureLinkKeys();
  const parsed = inputs.map((input) => ({ input, link: parsePostLink(input.value) }));
  const links = parsed.flatMap(({ link }) => link ?? []);
  const inScope = (accountId: string) => scope === null || scope.includes(accountId);

  const [find, accounts, requests, memberships] = await Promise.all([
    postsByLinks(links),
    prisma.account.findMany({
      where: { status: 'ACTIVE', isActive: true, ...(scope === null ? {} : { id: { in: scope } }) },
      select: { id: true, name: true, username: true, url: true, platform: { select: { code: true } } },
    }),
    prisma.campaignUrl.findMany({
      where: { campaignId, linkKey: { in: links.map((link) => link.key) } },
      select: { linkKey: true, status: true },
    }),
    prisma.campaignPost.findMany({
      where: { campaignId, post: { linkKey: { in: links.map((link) => link.key) } } },
      select: { postId: true, status: true },
    }),
  ]);
  const byHandle = new Map<string, (typeof accounts)[number]>();
  for (const account of accounts) {
    for (const handle of accountHandles(account)) byHandle.set(`${linkPlatform(account.platform.code)}|${handle}`, account);
  }
  const requested = new Map(requests.map((row) => [row.linkKey, row.status]));
  const membership = new Map(memberships.map((row) => [row.postId, row.status]));
  const seen = new Map<string, number>();

  // المطابقة بالمعرّف قد تأتي بمنشورٍ مفتاحه غير مفتاح الرابط
  const extra = links.flatMap((link) => find(link)?.id ?? []).filter((id) => !membership.has(id));
  if (extra.length > 0) {
    const rows = await prisma.campaignPost.findMany({
      where: { campaignId, postId: { in: extra } }, select: { postId: true, status: true },
    });
    for (const row of rows) membership.set(row.postId, row.status);
  }

  return parsed.map(({ input, link }) => {
    const row = (state: LinkRowState, message: string, more: Partial<LinkRow> = {}): LinkRow => ({
      line: input.line, input: input.value.slice(0, 500), url: link?.url ?? null, linkKey: link?.key ?? null,
      platform: link?.platform ?? null, state, message, postId: null, text: null, accountId: null, accountName: null, ...more,
    });
    if (!link) return row('invalid', 'ليس رابطاً صالحاً');

    const post = find(link);
    const identity = post ? `post:${post.id}` : link.key;
    const twin = seen.get(identity);
    if (twin !== undefined) return row('duplicate', `مكرّر مع السطر ${twin}`);
    seen.set(identity, input.line);

    if (post && !post.isHidden && inScope(post.accountId)) {
      const found = { postId: post.id, text: truncate(post.text, 140), accountId: post.accountId, accountName: post.account.name };
      switch (membership.get(post.id)) {
        case 'APPROVED': return row('linked', 'مرتبط بالحملة من قبل', found);
        case 'EXCLUDED': return row('excluded', 'استُبعد من الحملة سابقاً، ولا يعود إلا بموافقتك', found);
        case 'PENDING': return row('suggested', `${LINK_STATUS.PENDING.label} — يُعتمد بهذه الإضافة`, found);
        default: return row('ready', 'موجود في المنصة، ويُربط مباشرة', found);
      }
    }
    if (post?.isHidden && inScope(post.accountId)) return row('invalid', 'المنشور مخفيّ من المنصة، فلا يُربط');
    if (link.opaque) return row('invalid', 'رابط مشاركة مختصر. افتحه في المتصفّح ثم انسخ الرابط الكامل من شريط العنوان');
    if (!link.isPost) {
      return row('invalid', link.platform ? 'رابط صفحة أو حساب، لا رابط منشور' : 'غير موجود، ومنصّته غير مدعومة في الاستخراج');
    }

    const status = requested.get(link.key);
    if (status && !['REJECTED', 'FAILED', 'NOT_FOUND', 'LINKED'].includes(status)) {
      return row('requested', `مطلوب من قبل: ${URL_STATUS[status].label}`);
    }

    const chosen = input.accountId ? accounts.find((account) => account.id === input.accountId) : undefined;
    const byLink = link.handle ? byHandle.get(`${link.platform}|${handleKey(link.handle)}`) : undefined;
    const account = byLink ?? (chosen && linkPlatform(chosen.platform.code) === link.platform ? chosen : undefined);
    if (!account) {
      return row('needs_account', link.handle && link.platform
        ? `الحساب «${link.handle}» على ${LINK_PLATFORM_LABELS[link.platform]} غير مرصود. أضفه أولاً أو اختر حسابه`
        : 'لا يظهر صاحب المنشور في الرابط. اختر حسابه');
    }
    if (link.platform === 'x' && !xPublishedAt(link.id!)) return row('invalid', 'رقم المنشور في الرابط غير صالح');
    return row('missing', 'غير موجود، ويحتاج استخراجاً', { accountId: account.id, accountName: account.name });
  });
}

// ══════════ سقف اليوم ══════════

const capKey = () => `campaign-urls:${todayKey()}`;
const CAP_WINDOW = 2 * 86_400;

export async function remainingUrlQuota(): Promise<{ cap: number; remaining: number }> {
  const cap = await getCampaignUrlDailyCap();
  return { cap, remaining: (await reserveQuota(capKey(), 0, cap, CAP_WINDOW)).remaining };
}

/** يحجز ما أمكن — والباقي ينتظر موافقةً في يومٍ آخر */
async function reserveUrls(wanted: number): Promise<number> {
  const cap = await getCampaignUrlDailyCap();
  for (let amount = wanted; amount > 0; ) {
    const outcome = await reserveQuota(capKey(), amount, cap, CAP_WINDOW);
    if (outcome.allowed) return amount;
    amount = Math.min(amount - 1, outcome.remaining);
  }
  return 0;
}

export interface SubmitResult {
  links: LinkResult;
  queued: number;
  needsApproval: number;
  needsAccount: number;
  overCap: number;
  duplicates: number;
  invalid: number;
  already: number;
  rows: LinkRow[];
}

/** تنفيذ الإضافة: ربط الموجود، وطلب المفقود إن أُذن */
export async function submitLinks(options: {
  campaignId: string;
  scope: AccountScope;
  actorId: string;
  /** يملك صلاحية الاستخراج — فطلبه لا ينتظر موافقة */
  canExtract: boolean;
  inputs: LinkInput[];
  method: Extract<CampaignLinkMethod, 'URL' | 'EXCEL'>;
  extractMissing: boolean;
  restoreExcluded: boolean;
}): Promise<SubmitResult> {
  const { campaignId, scope, actorId, method } = options;
  const rows = await resolveLinks(campaignId, scope, options.inputs);
  const of = (...states: LinkRowState[]) => rows.filter((row) => states.includes(row.state));

  const links = await linkPosts({
    campaignId, scope, actorId, method,
    postIds: of('ready', 'suggested', ...(options.restoreExcluded ? (['excluded'] as const) : [])).flatMap((row) => row.postId ?? []),
    reason: method === 'EXCEL' ? 'رابط في ملف Excel' : 'رابط أضافه المستخدم',
    restoreExcluded: options.restoreExcluded,
  });

  const missing = options.extractMissing ? of('missing') : [];
  const orphan = options.extractMissing ? of('needs_account') : [];
  const granted = options.canExtract ? await reserveUrls(missing.length) : 0;
  const now = new Date();
  const requests = [
    ...missing.map((row, index) => ({
      row,
      status: (index < granted ? 'QUEUED' : 'NEEDS_APPROVAL') as CampaignUrlStatus,
      message: options.canExtract && index >= granted ? 'بلغت الحملات سقف الاستخراج اليومي. وافق عليه غداً' : null,
    })),
    ...orphan.map((row) => ({ row, status: 'NEEDS_ACCOUNT' as CampaignUrlStatus, message: null })),
  ];
  for (const { row, status, message } of requests) {
    const data = {
      url: row.url!, platform: row.platform, accountId: row.accountId, method, status, message,
      runId: null, postId: null, requestedById: actorId,
      approvedById: status === 'QUEUED' ? actorId : null,
      approvedAt: status === 'QUEUED' ? now : null,
    };
    await prisma.campaignUrl.upsert({
      where: { campaignId_linkKey: { campaignId, linkKey: row.linkKey! } },
      create: { campaignId, linkKey: row.linkKey!, ...data },
      update: data,
    });
  }
  if (granted > 0) await dispatchCampaignUrls();

  return {
    links,
    queued: granted,
    needsApproval: missing.length - granted,
    needsAccount: orphan.length,
    overCap: options.canExtract ? missing.length - granted : 0,
    duplicates: of('duplicate').length,
    invalid: of('invalid').length,
    already: of('linked', 'requested').length,
    rows,
  };
}

/** الموافقة على الاستخراج أو إعادته — لمن يملك صلاحية تشغيله */
export async function approveUrls(campaignId: string, ids: string[], actorId: string, scope: AccountScope): Promise<{ queued: number; overCap: number }> {
  const rows = await prisma.campaignUrl.findMany({
    where: {
      id: { in: ids }, campaignId, status: { in: ['NEEDS_APPROVAL', 'FAILED', 'NOT_FOUND'] },
      accountId: scope === null ? { not: null } : { in: scope },
    },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });
  const granted = await reserveUrls(rows.length);
  const { count } = await prisma.campaignUrl.updateMany({
    where: { id: { in: rows.slice(0, granted).map((row) => row.id) }, status: { in: ['NEEDS_APPROVAL', 'FAILED', 'NOT_FOUND'] } },
    data: { status: 'QUEUED', message: null, runId: null, approvedById: actorId, approvedAt: new Date() },
  });
  if (count < granted) await refundQuota(capKey(), granted - count);
  if (count > 0) await dispatchCampaignUrls();
  return { queued: count, overCap: rows.length - granted };
}

export async function rejectUrls(campaignId: string, ids: string[], scope: AccountScope): Promise<number> {
  const { count } = await prisma.campaignUrl.updateMany({
    where: {
      id: { in: ids }, campaignId, status: { in: [...OPEN, 'FAILED', 'NOT_FOUND'] },
      ...(scope === null ? {} : { OR: [{ accountId: { in: scope } }, { accountId: null }] }),
    },
    data: { status: 'REJECTED', message: null },
  });
  return count;
}

/** تحديد حساب رابطٍ لا يظهر صاحبه — ثم ينتظر الموافقة كغيره */
export async function assignUrlAccount(campaignId: string, id: string, accountId: string, scope: AccountScope): Promise<boolean> {
  if (scope !== null && !scope.includes(accountId)) return false;
  const [request, account] = await Promise.all([
    prisma.campaignUrl.findFirst({ where: { id, campaignId, status: 'NEEDS_ACCOUNT' }, select: { platform: true } }),
    prisma.account.findUnique({ where: { id: accountId }, select: { platform: { select: { code: true } } } }),
  ]);
  if (!request || !account || linkPlatform(account.platform.code) !== request.platform) return false;
  const { count } = await prisma.campaignUrl.updateMany({
    where: { id, status: 'NEEDS_ACCOUNT' }, data: { accountId, status: 'NEEDS_APPROVAL', message: null },
  });
  return count === 1;
}

// ══════════ الإرسال والتسوية ══════════

const REQUEST_SELECT = {
  id: true, campaignId: true, url: true, linkKey: true, platform: true, accountId: true, method: true,
  requestedById: true, approvedById: true,
} satisfies Prisma.CampaignUrlSelect;
type Request = Prisma.CampaignUrlGetPayload<{ select: typeof REQUEST_SELECT }>;

/** ربط ما صار موجوداً. يعيد معرّفات ما سُوّي */
async function linkFound(requests: Request[]): Promise<Set<string>> {
  const settled = new Set<string>();
  const parsed = requests.flatMap((request) => {
    const link = parsePostLink(request.url);
    return link ? [{ request, link }] : [];
  });
  if (parsed.length === 0) return settled;
  const find = await postsByLinks(parsed.map(({ link }) => link));
  for (const { request, link } of parsed) {
    const post = find(link);
    if (!post || post.isHidden) continue;
    await settleWithPost(request, post.id, 'APPROVED');
    settled.add(request.id);
  }
  return settled;
}

async function settleWithPost(request: Request, postId: string, status: 'APPROVED' | 'PENDING', reason?: string): Promise<void> {
  const outcome = await linkPosts({
    campaignId: request.campaignId, postIds: [postId], method: request.method, scope: null, status,
    actorId: request.approvedById ?? request.requestedById,
    linkedById: request.requestedById,
    reason: reason ?? (request.method === 'EXCEL' ? 'رابط في ملف Excel، واستُخرج' : 'رابط أضافه المستخدم، واستُخرج'),
  });
  await prisma.campaignUrl.update({
    where: { id: request.id },
    data: {
      status: 'LINKED', postId,
      message: outcome.excluded.length > 0 ? 'وُجد المنشور، لكنه مستبعد من الحملة' : status === 'PENDING' ? 'رُبط بانتظار المراجعة' : null,
    },
  });
}

/** نهاية تشغيلةٍ بروابط: كلّ رابطٍ يصير مرتبطاً أو «لم يُعثر عليه» أو متعذّراً */
export async function settleCampaignRun(runId: string): Promise<void> {
  const run = await prisma.extractionRun.findUnique({
    where: { id: runId }, select: { status: true, postUrls: true, errorMessage: true },
  });
  if (!run || run.postUrls.length === 0 || run.status === 'PENDING' || run.status === 'RUNNING') return;

  const requests = await prisma.campaignUrl.findMany({ where: { runId, status: 'EXTRACTING' }, select: REQUEST_SELECT });
  const settled = await linkFound(requests);
  let rest = requests.filter((request) => !settled.has(request.id));

  // منشورٌ واحد لرابط فيسبوك واحد، بمعرّفٍ غير الذي في الرابط
  if (rest.length === 1 && requests.length === 1 && rest[0]!.platform === 'facebook') {
    const saved = await prisma.post.findMany({
      where: { extractionRunId: runId, isHidden: false }, select: { id: true }, take: 2,
    });
    if (saved.length === 1) {
      await settleWithPost(rest[0]!, saved[0]!.id, 'PENDING', 'أعاد فيسبوك لهذا الرابط منشوراً بمعرّف مختلف. تأكّد أنه المقصود');
      rest = [];
    }
  }

  if (rest.length > 0) {
    const failed = run.status === 'FAILED' || run.status === 'CANCELLED';
    await prisma.campaignUrl.updateMany({
      where: { id: { in: rest.map((request) => request.id) }, status: 'EXTRACTING' },
      data: failed
        ? { status: 'FAILED', message: run.errorMessage?.slice(0, 300) ?? 'أُلغيت عملية الاستخراج' }
        : { status: 'NOT_FOUND', message: 'لم يُعده المصدر: قد يكون محذوفاً أو خاصاً، أو ردّاً والردود مستبعدة' },
    });
  }

  await notifyRequesters(requests, rest.length);
  await dispatchCampaignUrls();
}

async function notifyRequesters(requests: Request[], missing: number): Promise<void> {
  const first = requests[0];
  if (!first?.requestedById) return;
  const campaign = await prisma.campaign.findUnique({ where: { id: first.campaignId }, select: { name: true } });
  await notify({
    type: 'CAMPAIGN',
    severity: missing > 0 ? 'WARNING' : 'SUCCESS',
    title: `روابط حملة «${campaign?.name ?? ''}»`,
    body: missing > 0
      ? `رُبط ${requests.length - missing} من ${requests.length}. راجع ما لم يُعثر عليه.`
      : `استُخرج ${requests.length} من الروابط المطلوبة ورُبط بالحملة.`,
    link: `/campaigns/${first.campaignId}?tab=posts`,
    entityType: 'campaign',
    entityId: first.campaignId,
    userId: first.requestedById,
  });
}

/**
 * إرسال المنتظر إلى الاستخراج — تشغيلةً واحدة لكلّ حساب في الوقت الواحد.
 *
 * وتُستدعى من ثلاثة مواضع: بعد الطلب، وبعد كلّ تشغيلة، ومن مكنسة العامل.
 * فالصفّ يُحجز بتحديثٍ مشروط قبل الإنشاء، ولا تُرسله اثنتان.
 */
export async function dispatchCampaignUrls(): Promise<number> {
  const { createExtractionRun, ExtractionError } = await import('@/lib/extraction/service');
  const queued = await prisma.campaignUrl.findMany({
    where: { status: 'QUEUED', accountId: { not: null }, campaign: { archivedAt: null } },
    select: { ...REQUEST_SELECT },
    orderBy: { approvedAt: 'asc' },
    take: 500,
  });
  const settled = await linkFound(queued);
  if (settled.size > 0) await refundQuota(capKey(), settled.size);

  const byAccount = new Map<string, Request[]>();
  for (const request of queued) {
    if (settled.has(request.id)) continue;
    byAccount.set(request.accountId!, [...(byAccount.get(request.accountId!) ?? []), request]);
  }
  const busy = new Set((await prisma.extractionRun.findMany({
    where: { accountId: { in: [...byAccount.keys()] }, status: { in: ['PENDING', 'RUNNING'] } }, select: { accountId: true },
  })).map((run) => run.accountId));

  let runs = 0;
  for (const [accountId, requests] of byAccount) {
    if (busy.has(accountId)) continue;
    const plan = planRun(requests);
    const claimed = await prisma.campaignUrl.updateManyAndReturn({
      where: { id: { in: plan.requests.map((request) => request.id) }, status: 'QUEUED' },
      data: { status: 'EXTRACTING', runId: null },
      select: REQUEST_SELECT,
    });
    if (claimed.length === 0) continue;
    const ids = { id: { in: claimed.map((request) => request.id) } };
    try {
      const { run, queued: accepted } = await createExtractionRun({
        accountId,
        trigger: 'MANUAL',
        requestedById: claimed[0]!.approvedById,
        postUrls: claimed.map((request) => request.url),
        maxItems: plan.maxItems,
        fromDate: plan.day,
        toDate: plan.day,
      });
      await prisma.campaignUrl.updateMany({
        where: ids,
        data: accepted ? { runId: run.id } : { status: 'FAILED', message: 'طابور الاستخراج غير متاح. أعد المحاولة بعد قليل' },
      });
      if (accepted) runs += 1;
      else await refundQuota(capKey(), claimed.length);
    } catch (error) {
      const open = await prisma.extractionRun.count({ where: { accountId, status: { in: ['PENDING', 'RUNNING'] } } });
      // سبقتنا تشغيلةٌ أخرى إلى الحساب — يعود إلى الطابور
      await prisma.campaignUrl.updateMany({
        where: ids,
        data: open > 0
          ? { status: 'QUEUED' }
          : { status: 'FAILED', message: error instanceof ExtractionError ? error.message.slice(0, 300) : 'تعذّر إنشاء عملية الاستخراج' },
      });
      if (open === 0) await refundQuota(capKey(), claimed.length);
    }
  }
  return runs;
}

/** ما يدخل تشغيلةً واحدة: رابط فيسبوك وحده، ودفعةٌ لإنستغرام، ويومٌ لإكس */
function planRun(requests: Request[]): { requests: Request[]; maxItems: number; day: string | null } {
  const platform = requests[0]!.platform;
  if (platform === 'x') {
    const dayOf = (request: Request) => {
      const id = parsePostLink(request.url)?.id;
      const date = id ? xPublishedAt(id) : null;
      return date ? dayKey(date) : null;
    };
    const day = dayOf(requests[0]!);
    return { requests: requests.filter((request) => dayOf(request) === day), maxItems: X_DAY_ITEMS, day };
  }
  const batch = requests.slice(0, platform === 'instagram' ? INSTAGRAM_BATCH : 1);
  return { requests: batch, maxItems: batch.length, day: null };
}

/** مكنسة العامل: ما علق بين الإنشاء والتسوية، وما صار موجوداً من طريقٍ آخر */
export async function sweepCampaignUrls(): Promise<void> {
  await ensureLinkKeys();
  // حُجز ولم تُنشأ تشغيلته: توقّف العامل بينهما
  await prisma.campaignUrl.updateMany({
    where: { status: 'EXTRACTING', runId: null, updatedAt: { lt: new Date(Date.now() - 5 * 60_000) } },
    data: { status: 'QUEUED' },
  });
  const extracting = await prisma.campaignUrl.findMany({
    where: { status: 'EXTRACTING', runId: { not: null } }, select: { runId: true }, distinct: ['runId'],
  });
  for (const { runId } of extracting) {
    const exists = await prisma.extractionRun.count({ where: { id: runId! } });
    if (exists > 0) await settleCampaignRun(runId!);
    else await prisma.campaignUrl.updateMany({ where: { runId, status: 'EXTRACTING' }, data: { status: 'QUEUED', runId: null } });
  }
  await linkFound(await prisma.campaignUrl.findMany({
    where: { status: { in: ['NEEDS_ACCOUNT', 'NEEDS_APPROVAL', 'NOT_FOUND', 'FAILED'] }, campaign: { archivedAt: null } },
    select: REQUEST_SELECT,
    take: 500,
  }));
  await dispatchCampaignUrls();
}
