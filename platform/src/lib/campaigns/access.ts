import 'server-only';
import type { Prisma } from '@/generated/prisma';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/api';
import { scopeCovers, type AccountScope } from '@/lib/auth/account-scope';

/**
 * من يرى الحملة، ومن يعدّلها.
 *
 * ★ الحملة تجمع حسابات، فالوصول إليها يمرّ بنطاق الحسابات.
 *
 *   من نطاقه مقيّد يرى الحملات التي له فيها حساب أو أنشأها أو يديرها أو
 *   كُلّف بمهمةٍ فيها، وأرقامُه فيها من حساباته وحدها. ولا يعدّل حملةً فيها حسابٌ لا يراه:
 *   تعديل قواعدها يربط منشورات لا يحقّ له رؤيتها.
 */
export function visibleCampaigns(scope: AccountScope, userId: string): Prisma.CampaignWhereInput {
  if (scope === null) return {};
  return {
    OR: [
      { accounts: { some: { accountId: { in: scope } } } },
      { createdById: userId },
      { managerId: userId },
      { tasks: { some: { assigneeId: userId } } },
    ],
  };
}

/** منشورات الحملة التي يراها — والمخفيّ من المنصة مخفيٌّ هنا */
export function visibleLinks(scope: AccountScope): Prisma.CampaignPostWhereInput {
  return { post: { isHidden: false, ...(scope === null ? {} : { accountId: { in: scope } }) } };
}

export async function requireCampaign(id: string, scope: AccountScope, userId: string) {
  const campaign = await prisma.campaign.findFirst({
    where: { id, ...visibleCampaigns(scope, userId) },
    include: { accounts: { select: { accountId: true, role: true } } },
  });
  if (!campaign) throw errors.notFound('الحملة غير موجودة');
  return campaign;
}

export type LoadedCampaign = Awaited<ReturnType<typeof requireCampaign>>;

/** للتعديل: حملةٌ قائمة وكلّ حساباتها في نطاق المستخدم */
export async function requireEditableCampaign(id: string, scope: AccountScope, userId: string) {
  const campaign = await requireCampaign(id, scope, userId);
  if (!scopeCovers(scope, campaign.accounts.map((row) => row.accountId))) {
    throw errors.forbidden('في الحملة حسابات خارج نطاقك، فلا يمكنك تعديلها');
  }
  assertOpen(campaign);
  return campaign;
}

export function assertOpen(campaign: { archivedAt: Date | null }): void {
  if (campaign.archivedAt) throw errors.conflict('الحملة مؤرشفة. استعدها من الأرشيف قبل تعديلها');
}

/** هل في الحملة ما لا يراه المستخدم؟ — فتُعرض أرقامه «ضمن الحسابات المتاحة لك» */
export async function isPartialView(campaign: LoadedCampaign, scope: AccountScope): Promise<boolean> {
  if (scope === null) return false;
  if (!scopeCovers(scope, campaign.accounts.map((row) => row.accountId))) return true;
  const outside = await prisma.campaignPost.findFirst({
    where: { campaignId: campaign.id, status: 'APPROVED', post: { accountId: { notIn: scope } } },
    select: { id: true },
  });
  return outside !== null;
}
