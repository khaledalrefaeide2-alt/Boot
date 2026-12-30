import 'server-only';
import { getAccountScope } from '@/lib/auth/account-scope';
import type { Permission } from '@/lib/auth/rbac';
import { guardMutationRate, requireCsrf, requirePermission } from '@/lib/api';
import { requireCampaign, requireEditableCampaign } from './access';

export type CampaignParams = { params: Promise<{ id: string }> };

/** قراءة: الصلاحية، ثم النطاق، ثم الحملة */
export async function readCampaign(permission: Permission, params: Promise<{ id: string }>) {
  const actor = await requirePermission(permission);
  const [{ id }, scope] = await Promise.all([params, getAccountScope()]);
  return { actor, scope, campaign: await requireCampaign(id, scope, actor.id) };
}

/** كتابة: ومعها رمز الحماية وحدّ العمليات */
export async function writeCampaign(
  permission: Permission,
  params: Promise<{ id: string }>,
  /** تعديل الحملة نفسها يلزمه نطاقٌ يشمل حساباتها — والربط والمراجعة لا */
  { edit = false }: { edit?: boolean } = {},
) {
  const actor = await requirePermission(permission);
  await requireCsrf();
  await guardMutationRate(actor.id);
  const [{ id }, scope] = await Promise.all([params, getAccountScope()]);
  const load = edit ? requireEditableCampaign : requireCampaign;
  return { actor, scope, campaign: await load(id, scope, actor.id) };
}
