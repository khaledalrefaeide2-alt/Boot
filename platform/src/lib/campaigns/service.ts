import 'server-only';
import type { Prisma } from '@/generated/prisma';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/api';
import { scopeCovers, type AccountScope } from '@/lib/auth/account-scope';
import { CAMPAIGN_METRICS, campaignDays, fromColumn } from '@/lib/domain/campaigns';
import { dayColumn } from '@/lib/domain/time-zone';
import type { CampaignInput, listCampaignsSchema } from '@/lib/validation/campaigns';
import type { z } from 'zod';
import { isPartialView, visibleCampaigns, visibleLinks, type LoadedCampaign } from './access';
import { scanCampaign, type ScanResult } from './linking';
import { getCombinedTotals, getKpiProgress, getTotalsByCampaign } from './stats';

/** الحساب المختار يجب أن يكون موجوداً وفي نطاق من يختاره */
async function assertAccounts(input: CampaignInput, scope: AccountScope): Promise<void> {
  const ids = [...new Set(input.accounts.map((row) => row.accountId))];
  if (!scopeCovers(scope, ids)) throw errors.forbidden('اخترت حساباً خارج نطاقك');
  if (scope !== null && ids.length === 0) {
    throw errors.badRequest('اختر حساباً واحداً على الأقل: نطاقك محصور بحسابات بعينها');
  }
  const found = await prisma.account.count({ where: { id: { in: ids } } });
  if (found < ids.length) throw errors.badRequest('أحد الحسابات المختارة لم يعد موجوداً');
  if (input.managerId && !(await prisma.user.count({ where: { id: input.managerId, status: 'ACTIVE' } }))) {
    throw errors.badRequest('مسؤول الحملة المختار غير موجود أو معطّل');
  }
}

const basics = (input: CampaignInput) => ({
  name: input.name, description: input.description, objectives: input.objectives, department: input.department,
  teams: input.teams, status: input.status, managerId: input.managerId,
  startDate: dayColumn(input.startDate), endDate: dayColumn(input.endDate),
});

const uniqueAccounts = (input: CampaignInput) =>
  [...new Map(input.accounts.map((row) => [row.accountId, row])).values()];

const isDuplicateName = (error: unknown) => (error as { code?: string } | null)?.code === 'P2002';

export async function createCampaign(input: CampaignInput, scope: AccountScope, actorId: string): Promise<{ id: string; scan: ScanResult }> {
  await assertAccounts(input, scope);
  const campaign = await prisma.campaign.create({
    data: {
      ...basics(input),
      createdById: actorId,
      accounts: { createMany: { data: uniqueAccounts(input) } },
      rules: { create: input.rules.map(({ id: _id, ...rule }, sortOrder) => ({ ...rule, sortOrder })) },
      kpis: { create: input.kpis.map(({ id: _id, ...kpi }, sortOrder) => ({ ...kpi, sortOrder })) },
    },
    select: { id: true },
  }).catch((error: unknown) => {
    if (isDuplicateName(error)) throw errors.conflict('توجد حملة بهذا الاسم');
    throw error;
  });
  return { id: campaign.id, scan: await scanCampaign(campaign.id, { full: true }) };
}

/**
 * التعديل يُبقي ما له معرّف ولا يُعيد إنشاءه.
 *
 * حذفُ القواعد وإعادتها كان يقطع كلّ منشورٍ عن القاعدة التي جاءت به، ويمحو
 * القيم التي أُدخلت يدوياً في المؤشرات.
 */
export async function updateCampaign(campaign: LoadedCampaign, input: CampaignInput, scope: AccountScope): Promise<ScanResult> {
  await assertAccounts(input, scope);
  const campaignId = campaign.id;
  await prisma.$transaction(async (tx) => {
    await tx.campaign.update({ where: { id: campaignId }, data: basics(input) });

    await tx.campaignAccount.deleteMany({ where: { campaignId } });
    await tx.campaignAccount.createMany({ data: uniqueAccounts(input).map((row) => ({ campaignId, ...row })) });

    const [rules, kpis] = await Promise.all([
      tx.campaignRule.findMany({ where: { campaignId }, select: { id: true } }),
      tx.campaignKpi.findMany({ where: { campaignId }, select: { id: true, metric: true } }),
    ]);
    const ruleIds = new Set(rules.map((rule) => rule.id));
    await tx.campaignRule.deleteMany({ where: { campaignId, id: { notIn: input.rules.flatMap((rule) => rule.id ?? []) } } });
    for (const [sortOrder, { id, ...rule }] of input.rules.entries()) {
      if (id && ruleIds.has(id)) await tx.campaignRule.update({ where: { id }, data: { ...rule, sortOrder } });
      else await tx.campaignRule.create({ data: { ...rule, campaignId, sortOrder } });
    }
    const kpiMetric = new Map(kpis.map((kpi) => [kpi.id, kpi.metric]));
    await tx.campaignKpi.deleteMany({ where: { campaignId, id: { notIn: input.kpis.flatMap((kpi) => kpi.id ?? []) } } });
    for (const [sortOrder, { id, ...kpi }] of input.kpis.entries()) {
      if (id && kpiMetric.has(id)) {
        // المؤشر الذي بُدّل نوعه لا يرث قيمةً أُدخلت لغيره
        const reset = kpiMetric.get(id) === kpi.metric ? {} : { manualValue: null, manualSource: null, manualAt: null, manualById: null };
        await tx.campaignKpi.update({ where: { id }, data: { ...kpi, ...reset, sortOrder } });
      } else await tx.campaignKpi.create({ data: { ...kpi, campaignId, sortOrder } });
    }
  }).catch((error: unknown) => {
    if (isDuplicateName(error)) throw errors.conflict('توجد حملة بهذا الاسم');
    throw error;
  });
  return scanCampaign(campaignId, { full: true });
}

export async function listCampaigns(filters: z.infer<typeof listCampaignsSchema>, scope: AccountScope, userId: string) {
  const visible = visibleCampaigns(scope, userId);
  const where: Prisma.CampaignWhereInput = {
    AND: [
      visible,
      filters.archived === 'true' ? { archivedAt: { not: null } } : { archivedAt: null },
      filters.status ? { status: filters.status } : {},
      filters.department ? { department: filters.department } : {},
      // الحملة التي تتقاطع مع الفترة، لا التي تقع كلّها فيها
      filters.from ? { endDate: { gte: dayColumn(filters.from) } } : {},
      filters.to ? { startDate: { lte: dayColumn(filters.to) } } : {},
      filters.q
        ? { OR: ['name', 'description', 'department'].map((field) => ({ [field]: { contains: filters.q, mode: 'insensitive' } })) }
        : {},
    ],
  };
  const [campaigns, all] = await Promise.all([
    prisma.campaign.findMany({
      where,
      orderBy: [{ startDate: 'desc' }, { name: 'asc' }],
      select: {
        id: true, name: true, description: true, status: true, startDate: true, endDate: true, department: true,
        coverKey: true, archivedAt: true, manager: { select: { name: true } },
        accounts: { select: { accountId: true } },
      },
    }),
    prisma.campaign.findMany({
      where: { AND: [visible, { archivedAt: null }] }, select: { id: true, status: true, department: true },
    }),
  ]);

  const ids = campaigns.map((campaign) => campaign.id);
  const [totals, combined, pending, outside] = await Promise.all([
    getTotalsByCampaign(ids, scope),
    getCombinedTotals(all.map((campaign) => campaign.id), scope),
    prisma.campaignPost.groupBy({
      by: ['campaignId'], where: { campaignId: { in: ids }, status: 'PENDING', ...visibleLinks(scope) }, _count: { _all: true },
    }),
    scope === null ? [] : prisma.campaignPost.groupBy({
      by: ['campaignId'], where: { campaignId: { in: ids }, status: 'APPROVED', post: { accountId: { notIn: scope } } },
    }),
  ]);
  const pendingCount = new Map(pending.map((row) => [row.campaignId, row._count._all]));
  const hasOutside = new Set(outside.map((row) => row.campaignId));

  const cards = await Promise.all(campaigns.map(async ({ accounts, manager, startDate, endDate, archivedAt, ...campaign }) => {
    const total = totals.get(campaign.id);
    const partial = hasOutside.has(campaign.id) || !scopeCovers(scope, accounts.map((row) => row.accountId));
    // نسبةٌ من هدف الحملة كلّها على أرقام بعضها رقمٌ كاذب
    const percent = partial ? null : (await getKpiProgress(campaign.id, scope, total)).percent;
    return {
      ...campaign,
      startDate: fromColumn(startDate)!, endDate: fromColumn(endDate)!, archived: archivedAt !== null,
      manager: manager?.name ?? null,
      accountsSelected: accounts.filter((row) => scope === null || scope.includes(row.accountId)).length,
      posts: total?.posts ?? 0, accounts: total?.accounts ?? 0, views: total?.views ?? null, engagement: total?.engagement ?? null,
      pending: pendingCount.get(campaign.id) ?? 0,
      partial, percent,
    };
  }));

  const count = (status: string) => all.filter((campaign) => campaign.status === status).length;
  return {
    campaigns: cards,
    summary: { active: count('ACTIVE'), planning: count('PLANNING'), completed: count('COMPLETED'), ...combined },
    departments: [...new Set(all.flatMap((campaign) => campaign.department ?? []))].sort((a, b) => a.localeCompare(b, 'ar')),
  };
}

export type CampaignCard = Awaited<ReturnType<typeof listCampaigns>>['campaigns'][number];

/** كلّ ما تحتاجه صفحة الحملة عدا المنشورات والرسوم — لكلٍّ منهما طلبه */
export async function getCampaignDetail(campaign: LoadedCampaign, scope: AccountScope) {
  const campaignId = campaign.id;
  const visible = (accountId: string) => scope === null || scope.includes(accountId);
  const [manager, creator, accounts, rules, phases, materials, tasks, links, urls, partial, progress] = await Promise.all([
    campaign.managerId ? prisma.user.findUnique({ where: { id: campaign.managerId }, select: { id: true, name: true } }) : null,
    campaign.createdById ? prisma.user.findUnique({ where: { id: campaign.createdById }, select: { name: true } }) : null,
    prisma.campaignAccount.findMany({
      where: { campaignId, ...(scope === null ? {} : { accountId: { in: scope } }) },
      select: {
        role: true,
        account: {
          select: {
            id: true, name: true, url: true, username: true, avatarUrl: true, avatarKey: true, isActive: true, lastExtractedAt: true,
            platform: { select: { id: true, name: true, code: true } },
          },
        },
      },
      orderBy: { account: { name: 'asc' } },
    }),
    prisma.campaignRule.findMany({ where: { campaignId }, orderBy: { sortOrder: 'asc' } }),
    prisma.campaignPhase.findMany({ where: { campaignId }, orderBy: [{ startDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }] }),
    prisma.campaignMaterial.findMany({
      where: { campaignId },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
      include: { assignee: { select: { id: true, name: true } }, _count: { select: { posts: { where: { status: 'APPROVED', ...visibleLinks(scope) } } } } },
    }),
    prisma.campaignTask.findMany({
      where: { campaignId },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
      include: { assignee: { select: { id: true, name: true } } },
    }),
    prisma.campaignPost.groupBy({ by: ['status'], where: { campaignId, ...visibleLinks(scope) }, _count: { _all: true } }),
    prisma.campaignUrl.count({ where: { campaignId, status: { in: ['NEEDS_ACCOUNT', 'NEEDS_APPROVAL', 'QUEUED', 'EXTRACTING'] } } }),
    isPartialView(campaign, scope),
    getKpiProgress(campaignId, scope),
  ]);
  const linkCount = (status: string) => links.find((row) => row.status === status)?._count._all ?? 0;

  return {
    id: campaignId,
    name: campaign.name, description: campaign.description, objectives: campaign.objectives,
    department: campaign.department, teams: campaign.teams, status: campaign.status,
    startDate: campaignDays(campaign).from, endDate: campaignDays(campaign).to,
    coverKey: campaign.coverKey, archived: campaign.archivedAt !== null,
    manager, createdBy: creator?.name ?? null,
    createdAt: campaign.createdAt.toISOString(), lastMatchedAt: campaign.lastMatchedAt?.toISOString() ?? null,
    /** يرى بعض الحملة لا كلّها */
    partial,
    editable: campaign.archivedAt === null && scopeCovers(scope, campaign.accounts.map((row) => row.accountId)),
    accounts: accounts
      .filter((row) => visible(row.account.id))
      .map(({ role, account }) => ({ role, ...account, lastExtractedAt: account.lastExtractedAt?.toISOString() ?? null })),
    rules: rules.map(({ campaignId: _campaign, sortOrder: _order, ...rule }) => rule),
    // من يرى بعض الحملة لا تُنسب أرقامه إلى هدفها، ولا يرى قيمةً أُدخلت عنها كلّها
    kpis: partial
      ? progress.kpis.map((kpi) => ({
          ...kpi, percent: null,
          ...(CAMPAIGN_METRICS[kpi.metric].manual ? { value: null, manualValue: null, manualSource: null } : {}),
        }))
      : progress.kpis,
    percent: partial ? null : progress.percent,
    phases: phases.map((phase) => ({
      id: phase.id, name: phase.name, description: phase.description,
      startDate: fromColumn(phase.startDate), endDate: fromColumn(phase.endDate),
    })),
    materials: materials.map((material) => ({
      id: material.id, title: material.title, materialKind: material.kind, status: material.status,
      dueDate: fromColumn(material.dueDate), phaseId: material.phaseId, assignee: material.assignee,
      url: material.url, notes: material.notes, posts: material._count.posts,
    })),
    tasks: tasks.map((task) => ({
      id: task.id, title: task.title, description: task.description, status: task.status,
      startDate: fromColumn(task.startDate), dueDate: fromColumn(task.dueDate), phaseId: task.phaseId,
      assignee: task.assignee, team: task.team, result: task.result, completedAt: task.completedAt?.toISOString() ?? null,
    })),
    counts: { approved: linkCount('APPROVED'), pending: linkCount('PENDING'), excluded: linkCount('EXCLUDED'), urls },
  };
}

export type CampaignDetail = Awaited<ReturnType<typeof getCampaignDetail>>;
