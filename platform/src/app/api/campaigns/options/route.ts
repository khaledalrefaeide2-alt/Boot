import { prisma } from '@/lib/db';
import { jsonError, jsonOk, requireAnyPermission } from '@/lib/api';
import { getSession } from '@/lib/auth/session';
import { can, PERMISSIONS } from '@/lib/auth/rbac';
import { getAccountScope } from '@/lib/auth/account-scope';
import { visibleCampaigns } from '@/lib/campaigns/access';
import { remainingUrlQuota } from '@/lib/campaigns/urls';

/** ما تختاره نماذج الحملات: الحملات القائمة، والمستخدمون بأسمائهم، والحسابات */
export async function GET() {
  try {
    const actor = await requireAnyPermission([PERMISSIONS.CAMPAIGNS_MANAGE, PERMISSIONS.CAMPAIGNS_LINK]);
    const [scope, user] = await Promise.all([getAccountScope(), getSession()]);
    const [campaigns, users, accounts, groups, quota] = await Promise.all([
      prisma.campaign.findMany({
        where: { AND: [visibleCampaigns(scope, actor.id), { archivedAt: null }] },
        orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
        select: { id: true, name: true, status: true },
      }),
      prisma.user.findMany({ where: { status: 'ACTIVE' }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      prisma.account.findMany({
        where: { status: 'ACTIVE', ...(scope === null ? {} : { id: { in: scope } }) },
        orderBy: { name: 'asc' },
        select: {
          id: true, name: true, username: true, ownership: true, groupId: true,
          platform: { select: { id: true, name: true, code: true } },
        },
      }),
      prisma.accountGroup.findMany({
        where: { status: 'ACTIVE' }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true },
      }),
      remainingUrlQuota(),
    ]);
    return jsonOk({ campaigns, users, accounts, groups, quota, canExtract: can(user, PERMISSIONS.EXTRACTION_RUN) });
  } catch (error) {
    return jsonError(error);
  }
}
