import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/db';
import {
  errors,
  guardMutationRate,
  jsonError,
  jsonOk,
  parseBody,
  requireCsrf,
  requirePermission,
} from '@/lib/api';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { getAccountScope, scopeAllows } from '@/lib/auth/account-scope';
import { bulkScheduleSchema } from '@/lib/validation/sources';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { extractionIntervalLabel } from '@/lib/domain/constants';
import { arabicPlural } from '@/lib/utils';

/**
 * تحويل عدّة حسابات بين السحب التلقائي واليدوي.
 *
 * كتابة واحدة كبقية الأفعال الجماعية: تنجح كلها أو تفشل كلها. والحسابات
 * خارج النطاق تُسقَط ويُرجَع عددها في `skipped` بلا تسميتها.
 *
 * ولا تُشغَّل هنا أيّ عملية: العامل الخلفي يلتقط المستحق في دورته التالية.
 */
export async function POST(request: NextRequest) {
  try {
    const actor = await requirePermission(PERMISSIONS.ACCOUNTS_MANAGE);
    await requireCsrf();
    await guardMutationRate(actor.id);

    const input = await parseBody(request, bulkScheduleSchema);
    const requested = [...new Set(input.accountIds)];
    const interval = input.extractionIntervalMinutes;

    const scope = await getAccountScope();
    const allowed = requested.filter((id) => scopeAllows(scope, id));
    if (allowed.length === 0) throw errors.notFound('لا توجد حسابات متاحة في هذا الطلب');

    // القيم السابقة تُقرأ قبل الكتابة — بها وحدها يُعكَس التعديل من السجلّ
    const before = await prisma.account.findMany({
      where: { id: { in: allowed } },
      select: { id: true, name: true, extractionIntervalMinutes: true },
    });
    const changed = before.filter((account) => account.extractionIntervalMinutes !== interval);

    const result = await prisma.account.updateMany({
      where: { id: { in: allowed } },
      data: { extractionIntervalMinutes: interval, ...(interval === 0 ? { nextRunAt: null } : {}) },
    });

    const label = extractionIntervalLabel(interval);
    const countLabel = `${result.count} ${arabicPlural(result.count, {
      one: 'حساب',
      two: 'حساب',
      few: 'حسابات',
      many: 'حساباً',
    })}`;

    await audit(actor, {
      action: AUDIT_ACTIONS.ACCOUNTS_SCHEDULE_CHANGED,
      entityType: 'account',
      entityId: null,
      summary:
        interval === 0
          ? `تحويل ${countLabel} إلى السحب اليدوي`
          : `تحويل ${countLabel} إلى السحب التلقائي (${label})`,
      metadata: {
        extractionIntervalMinutes: interval,
        requested: requested.length,
        updated: result.count,
        changed: changed.map((account) => ({
          id: account.id,
          name: account.name,
          from: account.extractionIntervalMinutes,
        })),
      },
    });

    return jsonOk({
      updated: result.count,
      skipped: requested.length - result.count,
      changed: changed.length,
      extractionIntervalMinutes: interval,
    });
  } catch (error) {
    return jsonError(error);
  }
}
