import 'server-only';
import type { CampaignReport, Prisma } from '@/generated/prisma';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/api';
import { scopeCovers, type AccountScope } from '@/lib/auth/account-scope';
import { REPORT_TYPE, campaignDays, clampRange, fromColumn, reportPeriod, type CampaignReportType, type DayRange } from '@/lib/domain/campaigns';
import { dayColumn, todayKey } from '@/lib/domain/time-zone';
import type { createReportSchema } from '@/lib/validation/campaigns';
import type { z } from 'zod';
import type { LoadedCampaign } from '../access';
import { autoNarrative, refreshNarrative } from './narrative';
import { buildSnapshot, type ReportFilters } from './snapshot';
import type { NarrativeKey, ReportHeader, ReportNarrative, ReportSnapshot } from './types';
import { buildReportView } from './view';

/**
 * دورة حياة التقرير: مسودةٌ تُعاد أرقامها وتُحرَّر، ثم معتمدٌ لا يتغيّر.
 *
 * والثبات يحرسه مُشغّلٌ في القاعدة نفسها، لا هذا الملف وحده: مسارٌ يُضاف
 * غداً وينسى الشرط يُرفض هناك.
 */
type CreateInput = z.infer<typeof createReportSchema>;

export const readSnapshot = (report: Pick<CampaignReport, 'snapshot'>) => report.snapshot as unknown as ReportSnapshot;
export const readNarrative = (report: Pick<CampaignReport, 'narrative'>) => report.narrative as unknown as ReportNarrative;
const readFilters = (report: Pick<CampaignReport, 'filters'>) => report.filters as unknown as ReportFilters;
const json = (value: unknown) => value as Prisma.InputJsonValue;

export function resolvePeriod(campaign: { startDate: Date; endDate: Date }, input: Pick<CreateInput, 'type' | 'anchor' | 'from' | 'to'>): DayRange {
  const bounds = campaignDays(campaign);
  const today = todayKey();
  const period = input.type === 'CUSTOM'
    ? clampRange({ from: input.from!, to: input.to! }, bounds)
    : reportPeriod(input.type, input.anchor ?? (today > bounds.to ? bounds.to : today), bounds);
  if (!period) throw errors.badRequest('الفترة المختارة خارج مدة الحملة');
  if (period.from > today) throw errors.badRequest('الفترة المختارة لم تبدأ بعد');
  return period;
}

const defaultTitle = (type: CampaignReportType, campaignName: string) => `تقرير ${REPORT_TYPE[type]} — ${campaignName}`;

export async function createReport(options: {
  campaign: LoadedCampaign;
  scope: AccountScope;
  actorId: string | null;
  input: CreateInput;
}): Promise<{ id: string; title: string }> {
  const { campaign, scope, input } = options;
  if (!scopeCovers(scope, input.accountIds) && input.accountIds.length > 0) throw errors.forbidden('اخترت حساباً خارج نطاقك');
  const period = resolvePeriod(campaign, input);
  const filters: ReportFilters = { platformIds: input.platformIds, accountIds: input.accountIds };
  const { snapshot, accountIds } = await buildSnapshot({ campaign, scope, type: input.type, period, filters });
  const seriesId = crypto.randomUUID();
  return prisma.campaignReport.create({
    data: {
      campaignId: campaign.id, seriesId, type: input.type, title: input.title ?? defaultTitle(input.type, campaign.name),
      periodFrom: dayColumn(period.from), periodTo: dayColumn(period.to), filters: json(filters), accountIds,
      snapshot: json(snapshot), narrative: json(autoNarrative(snapshot)), createdById: options.actorId,
    },
    select: { id: true, title: true },
  });
}

export async function requireReport(campaignId: string, reportId: string, scope: AccountScope): Promise<CampaignReport> {
  const report = await prisma.campaignReport.findFirst({ where: { id: reportId, campaignId } });
  // «غير موجود» لا «ممنوع»: وجودُه نفسه معلومةٌ عن حسابات لا يراها
  if (!report || !scopeCovers(scope, report.accountIds)) throw errors.notFound('التقرير غير موجود');
  return report;
}

export function assertDraft(report: Pick<CampaignReport, 'status'>): void {
  if (report.status !== 'DRAFT') throw errors.conflict('التقرير معتمد ولا يُعدّل. أنشئ منه نسخة جديدة');
}

/** إعادة أرقام المسودة من بيانات اللحظة */
async function rebuild(report: CampaignReport, campaign: LoadedCampaign, scope: AccountScope) {
  return buildSnapshot({
    campaign, scope, type: report.type, filters: readFilters(report),
    period: { from: fromColumn(report.periodFrom)!, to: fromColumn(report.periodTo)! },
  });
}

/** التحديث مشروطٌ بأنها ما زالت مسودة: من اعتمدها أثناء الحساب يغلب */
async function updateDraft(id: string, data: Prisma.CampaignReportUpdateManyMutationInput): Promise<void> {
  const { count } = await prisma.campaignReport.updateMany({ where: { id, status: 'DRAFT' }, data });
  if (count === 0) throw errors.conflict('التقرير معتمد ولا يُعدّل. أنشئ منه نسخة جديدة');
}

export async function refreshReport(report: CampaignReport, campaign: LoadedCampaign, scope: AccountScope): Promise<void> {
  assertDraft(report);
  const { snapshot, accountIds } = await rebuild(report, campaign, scope);
  await updateDraft(report.id, { snapshot: json(snapshot), accountIds, narrative: json(refreshNarrative(readNarrative(report), snapshot)) });
}

export async function editReport(report: CampaignReport, input: { title?: string; narrative?: Partial<Record<NarrativeKey, string>> }): Promise<void> {
  assertDraft(report);
  const narrative = { ...readNarrative(report) };
  for (const [key, text] of Object.entries(input.narrative ?? {}) as [NarrativeKey, string][]) {
    // حفظُ نصّ النموذج كما هو بعد قراءته مراجعةٌ له؛ أمّا الآلي الذي لم يُمسّ فيبقى آلياً
    if (narrative[key].text === text && narrative[key].source === 'auto') continue;
    narrative[key] = { text, source: 'edited', ai: narrative[key].ai && text !== '' };
  }
  await updateDraft(report.id, { ...(input.title ? { title: input.title } : {}), narrative: json(narrative) });
}

export async function applyAiNarrative(report: CampaignReport, texts: Record<NarrativeKey, string>): Promise<void> {
  assertDraft(report);
  const narrative = Object.fromEntries(
    (Object.entries(texts) as [NarrativeKey, string][]).map(([key, text]) => [key, { text, source: 'ai', ai: true }]),
  );
  await updateDraft(report.id, { narrative: json(narrative) });
}

export async function approveReport(report: CampaignReport, actorId: string): Promise<void> {
  assertDraft(report);
  if (Object.values(readNarrative(report)).some((part) => part.source === 'ai' && part.text)) {
    throw errors.conflict('في التقرير نصّ مولّد بالذكاء الاصطناعي لم يُراجع. راجعه واحفظه أولاً');
  }
  await updateDraft(report.id, { status: 'APPROVED', approvedById: actorId, approvedAt: new Date() });
}

/** نسخةٌ جديدة بأرقام اليوم. والسابقة تبقى كما اعتُمدت */
export async function reviseReport(report: CampaignReport, campaign: LoadedCampaign, scope: AccountScope, actorId: string): Promise<{ id: string }> {
  if (report.status !== 'APPROVED') throw errors.conflict('هذه مسودة. عدّلها مباشرة');
  const { snapshot, accountIds } = await rebuild(report, campaign, scope);
  const latest = await prisma.campaignReport.findFirstOrThrow({
    where: { seriesId: report.seriesId }, orderBy: { revision: 'desc' }, select: { id: true, revision: true, status: true },
  });
  if (latest.status === 'DRAFT') throw errors.conflict('لهذا التقرير نسخة مسودة قائمة. أكملها أو احذفها أولاً');
  return prisma.campaignReport.create({
    data: {
      campaignId: report.campaignId, seriesId: report.seriesId, revision: latest.revision + 1, type: report.type, title: report.title,
      periodFrom: report.periodFrom, periodTo: report.periodTo, filters: json(report.filters), accountIds, snapshot: json(snapshot),
      narrative: json(refreshNarrative(readNarrative(report), snapshot)), createdById: actorId,
    },
    select: { id: true },
  }).catch((error: unknown) => {
    if ((error as { code?: string } | null)?.code === 'P2002') throw errors.conflict('أُنشئت نسخة أخرى للتوّ. حدّث الصفحة');
    throw error;
  });
}

export async function deleteDraft(report: CampaignReport): Promise<void> {
  assertDraft(report);
  await prisma.campaignReport.deleteMany({ where: { id: report.id, status: 'DRAFT' } });
}

const LIST_SELECT = {
  id: true, seriesId: true, revision: true, type: true, status: true, title: true, periodFrom: true, periodTo: true,
  accountIds: true, createdById: true, createdAt: true, approvedById: true, approvedAt: true,
} as const;

export async function listReports(campaignId: string, scope: AccountScope) {
  const rows = (await prisma.campaignReport.findMany({
    where: { campaignId }, orderBy: [{ createdAt: 'desc' }, { revision: 'desc' }], select: LIST_SELECT, take: 200,
  })).filter((row) => scopeCovers(scope, row.accountIds));
  const names = await userNames(rows.flatMap((row) => [row.createdById, row.approvedById]));
  return rows.map(({ accountIds: _ids, createdById, approvedById, ...row }) => ({
    ...row, periodFrom: fromColumn(row.periodFrom)!, periodTo: fromColumn(row.periodTo)!,
    createdAt: row.createdAt.toISOString(), approvedAt: row.approvedAt?.toISOString() ?? null,
    createdBy: createdById ? names.get(createdById) ?? null : 'جدولة تلقائية', approvedBy: approvedById ? names.get(approvedById) ?? null : null,
  }));
}

export type ReportListItem = Awaited<ReturnType<typeof listReports>>[number];

async function userNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(ids.flatMap((id) => id ?? []))] } }, select: { id: true, name: true } });
  return new Map(users.map((user) => [user.id, user.name]));
}

export async function loadReportView(report: CampaignReport) {
  const names = await userNames([report.approvedById]);
  const header: ReportHeader = {
    id: report.id, type: report.type, title: report.title, revision: report.revision, approved: report.status === 'APPROVED',
    approvedAt: report.approvedAt?.toISOString() ?? null, approvedBy: names.get(report.approvedById ?? '') ?? null,
  };
  const snapshot = readSnapshot(report);
  return { snapshot, view: buildReportView(snapshot, readNarrative(report), header) };
}
