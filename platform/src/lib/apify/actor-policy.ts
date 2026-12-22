import 'server-only';
import { prisma } from '@/lib/db';
import { errors } from '@/lib/api';
import { can, PERMISSIONS, type PermissionSubject } from '@/lib/auth/rbac';
import { DEFAULT_ACTORS } from './inputs';

/**
 * من يُدخل مشغّلاً جديداً إلى المنصة.
 *
 * ★ معرّف المشغّل شيفرةٌ تُشغَّل بحسابنا، لا اسمٌ يُكتب في حقل.
 *
 *   المشغّل عند المزوّد برنامجٌ يكتبه أيّ أحد وينشره، ويعمل على حساب من
 *   شغّله ورصيده، وقد يُعطى رمزَ حسابه في بيئته. وكان الحقل مفتوحاً لكلّ
 *   من يملك إدارة الحسابات: مشرفٌ — أو من سرق جلسته — يكتب معرّف مشغّلٍ
 *   صنعه هو، ثمّ يضغط «تشغيل»، فيستنزف الرصيد أو يخرج بالرمز نفسه.
 *
 *   فإدخالُ مشغّلٍ **جديد** لمن يملك الإعدادات (المدير والمالك). والمشرف
 *   يختار ممّا اعتمدوه: المشغّلات الافتراضية، وما ضُبط افتراضاً لمنصة.
 *   ولا يُمنع من حفظ حسابٍ مشغّلُه قائمٌ من قبل ولم يغيّره.
 */
export async function assertActorAllowed(
  user: PermissionSubject,
  requested: string | null | undefined,
  current?: string | null,
): Promise<void> {
  if (!requested || requested === current) return;
  if (can(user, PERMISSIONS.SETTINGS_MANAGE)) return;
  if (Object.values(DEFAULT_ACTORS).includes(requested)) return;

  const approved = await prisma.platform.findFirst({
    where: { defaultActorId: requested },
    select: { id: true },
  });
  if (approved) return;

  throw errors.forbidden(
    'هذا المشغّل غير معتمد — إضافة مشغّل جديد تخصّ مدير النظام أو المالك. اختر مشغّلاً معتمداً أو اطلب منهم اعتماده.',
  );
}
