import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import { errors, jsonError, jsonOk, parseBody } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { assertOpen } from '@/lib/campaigns/access';
import { writeCampaign, type CampaignParams } from '@/lib/campaigns/http';
import { toColumn } from '@/lib/domain/campaigns';
import { notify } from '@/lib/notifications';
import { planDeleteSchema, planItemSchema, planUpdateSchema, taskProgressSchema, type PlanItemInput } from '@/lib/validation/campaigns';

const KIND_LABEL = { phase: 'مرحلة', material: 'مادة', task: 'مهمة' } as const;
const MAX_ITEMS = 300;

/** المرحلة من الحملة نفسها، والمكلَّف مستخدمٌ مفعّل، والبداية قبل النهاية */
async function assertLinks(campaignId: string, item: PlanItemInput): Promise<void> {
  const [from, to] = item.kind === 'phase' ? [item.startDate, item.endDate] : item.kind === 'task' ? [item.startDate, item.dueDate] : [null, null];
  if (from && to && from > to) throw errors.badRequest('تاريخ البداية بعد النهاية');
  if (item.kind === 'phase') return;
  if (item.phaseId && !(await prisma.campaignPhase.count({ where: { id: item.phaseId, campaignId } }))) {
    throw errors.badRequest('المرحلة المختارة ليست في هذه الحملة');
  }
  if (item.assigneeId && !(await prisma.user.count({ where: { id: item.assigneeId, status: 'ACTIVE' } }))) {
    throw errors.badRequest('المستخدم المكلَّف غير موجود أو معطّل');
  }
}

const phaseData = (item: Extract<PlanItemInput, { kind: 'phase' }>) => ({
  name: item.name, description: item.description, startDate: toColumn(item.startDate), endDate: toColumn(item.endDate),
});
const materialData = (item: Extract<PlanItemInput, { kind: 'material' }>) => ({
  title: item.title, kind: item.materialKind, status: item.status, dueDate: toColumn(item.dueDate),
  phaseId: item.phaseId, assigneeId: item.assigneeId, url: item.url, notes: item.notes,
});
const taskData = (item: Extract<PlanItemInput, { kind: 'task' }>) => ({
  title: item.title, description: item.description, status: item.status, startDate: toColumn(item.startDate), dueDate: toColumn(item.dueDate),
  phaseId: item.phaseId, assigneeId: item.assigneeId, team: item.team, result: item.result,
});

async function notifyAssignee(campaign: { id: string; name: string }, assigneeId: string | null, actorId: string, title: string): Promise<void> {
  if (!assigneeId || assigneeId === actorId) return;
  await notify({
    type: 'CAMPAIGN', title: `كُلّفت بمهمة في حملة «${campaign.name}»`, body: title,
    link: `/campaigns/${campaign.id}?tab=tasks`, entityType: 'campaign', entityId: campaign.id, userId: assigneeId,
  });
}

export async function POST(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign } = await writeCampaign(PERMISSIONS.CAMPAIGNS_MANAGE, params, { edit: true });
    const item = await parseBody(request, planItemSchema);
    await assertLinks(campaign.id, item);
    const where = { campaignId: campaign.id };
    const count = item.kind === 'phase' ? await prisma.campaignPhase.count({ where })
      : item.kind === 'material' ? await prisma.campaignMaterial.count({ where }) : await prisma.campaignTask.count({ where });
    if (count >= MAX_ITEMS) throw errors.badRequest(`بلغت الحملة الحدّ: ${MAX_ITEMS}`);

    const select = { id: true };
    const { id } = item.kind === 'phase' ? await prisma.campaignPhase.create({ data: { ...where, ...phaseData(item) }, select })
      : item.kind === 'material' ? await prisma.campaignMaterial.create({ data: { ...where, ...materialData(item) }, select })
        : await prisma.campaignTask.create({ data: { ...where, ...taskData(item), completedAt: item.status === 'DONE' ? new Date() : null }, select });
    if (item.kind === 'task') await notifyAssignee(campaign, item.assigneeId, actor.id, item.title);
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_UPDATED, entityType: 'campaign', entityId: campaign.id,
      summary: `إضافة ${KIND_LABEL[item.kind]} «${item.kind === 'phase' ? item.name : item.title}» إلى حملة «${campaign.name}»`,
    });
    return jsonOk({ id }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign } = await writeCampaign(PERMISSIONS.CAMPAIGNS_MANAGE, params, { edit: true });
    const { id, item } = await parseBody(request, planUpdateSchema);
    await assertLinks(campaign.id, item);
    const where = { id, campaignId: campaign.id };
    let count: number;
    if (item.kind === 'phase') ({ count } = await prisma.campaignPhase.updateMany({ where, data: phaseData(item) }));
    else if (item.kind === 'material') ({ count } = await prisma.campaignMaterial.updateMany({ where, data: materialData(item) }));
    else {
      const before = await prisma.campaignTask.findFirst({ where, select: { completedAt: true, assigneeId: true } });
      ({ count } = await prisma.campaignTask.updateMany({
        where, data: { ...taskData(item), completedAt: item.status === 'DONE' ? (before?.completedAt ?? new Date()) : null },
      }));
      if (before && before.assigneeId !== item.assigneeId) await notifyAssignee(campaign, item.assigneeId, actor.id, item.title);
    }
    if (count === 0) throw errors.notFound('العنصر لم يعد موجوداً في الخطة');
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_UPDATED, entityType: 'campaign', entityId: campaign.id,
      summary: `تعديل ${KIND_LABEL[item.kind]} «${item.kind === 'phase' ? item.name : item.title}» في حملة «${campaign.name}»`,
    });
    return jsonOk({ updated: true });
  } catch (error) {
    return jsonError(error);
  }
}

/** المكلَّف بمهمة يحدّث حالتها ونتيجتها — ولا يلزمه إذن إدارة الحملة كلّها */
export async function PUT(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign } = await writeCampaign(PERMISSIONS.CAMPAIGNS_VIEW, params);
    assertOpen(campaign);
    const input = await parseBody(request, taskProgressSchema);
    const task = await prisma.campaignTask.findFirst({
      where: { id: input.taskId, campaignId: campaign.id, assigneeId: actor.id }, select: { id: true, title: true, completedAt: true },
    });
    if (!task) throw errors.forbidden('المهمة ليست مسندة إليك');
    await prisma.campaignTask.update({
      where: { id: task.id },
      data: { status: input.status, result: input.result, completedAt: input.status === 'DONE' ? (task.completedAt ?? new Date()) : null },
    });
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_UPDATED, entityType: 'campaign', entityId: campaign.id,
      summary: `تحديث مهمة «${task.title}» في حملة «${campaign.name}»`, metadata: { status: input.status },
    });
    return jsonOk({ updated: true });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign } = await writeCampaign(PERMISSIONS.CAMPAIGNS_MANAGE, params, { edit: true });
    const { kind, id } = await parseBody(request, planDeleteSchema);
    const where = { id, campaignId: campaign.id };
    const { count } = kind === 'phase' ? await prisma.campaignPhase.deleteMany({ where })
      : kind === 'material' ? await prisma.campaignMaterial.deleteMany({ where }) : await prisma.campaignTask.deleteMany({ where });
    if (count === 0) throw errors.notFound('العنصر لم يعد موجوداً في الخطة');
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_UPDATED, entityType: 'campaign', entityId: campaign.id,
      summary: `حذف ${KIND_LABEL[kind]} من خطة حملة «${campaign.name}»`,
    });
    return jsonOk({ deleted: true });
  } catch (error) {
    return jsonError(error);
  }
}
