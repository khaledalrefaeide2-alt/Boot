import 'server-only';
import { headers } from 'next/headers';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import type { Role } from '@/generated/prisma';

/** الأفعال الحساسة التي تُسجَّل في سجل التدقيق */
export const AUDIT_ACTIONS = {
  LOGIN_SUCCESS: 'auth.login.success',
  LOGIN_FAILED: 'auth.login.failed',
  LOGIN_BLOCKED: 'auth.login.blocked',
  LOGOUT: 'auth.logout',
  PASSWORD_CHANGED: 'auth.password.changed',
  PASSWORD_RESET_REQUESTED: 'auth.password.reset_requested',
  PASSWORD_RESET_COMPLETED: 'auth.password.reset_completed',

  MFA_CONFIGURED: 'auth.mfa_configured',
  USER_CREATED: 'user.created',
  USER_UPDATED: 'user.updated',
  USER_APPROVED: 'user.approved',
  USER_DISABLED: 'user.disabled',
  USER_ENABLED: 'user.enabled',
  USER_ROLE_CHANGED: 'user.role_changed',
  USER_PASSWORD_RESET_BY_ADMIN: 'user.password_reset_by_admin',
  USER_SCOPE_CHANGED: 'user.scope_changed',

  PLATFORM_CREATED: 'platform.created',
  PLATFORM_UPDATED: 'platform.updated',
  PLATFORM_DELETED: 'platform.deleted',

  ACCOUNT_CREATED: 'account.created',
  ACCOUNT_UPDATED: 'account.updated',
  ACCOUNT_DELETED: 'account.deleted',
  ACCOUNTS_IMPORTED: 'account.imported',
  ACCOUNTS_GROUPED: 'account.grouped',
  ACCOUNTS_LIMITS_CHANGED: 'account.limits_changed',
  ACCOUNTS_SCHEDULE_CHANGED: 'account.schedule_changed',

  ASSISTANT_ASKED: 'assistant.asked',
  ASSISTANT_MEMORY_SAVED: 'assistant.memory.saved',
  ASSISTANT_MEMORY_UPDATED: 'assistant.memory.updated',
  ASSISTANT_MEMORY_DELETED: 'assistant.memory.deleted',
  POST_ANALYZED: 'post.analyzed',
  ANALYSIS_CORRECTED: 'analysis.corrected',
  ANALYSIS_GUIDANCE_CHANGED: 'analysis.guidance_changed',
  ANALYSIS_GUIDANCE_CAPTURED: 'analysis.guidance_captured',
  ANALYSIS_RUN_STARTED: 'analysis.run_started',
  ANALYSIS_RUN_CANCELLED: 'analysis.run_cancelled',

  EXTRACTION_STARTED: 'extraction.started',
  EXTRACTION_CANCELLED: 'extraction.cancelled',
  BACKFILL_STARTED: 'backfill.started',
  BACKFILL_CANCELLED: 'backfill.cancelled',
  EXTRACTION_COMPLETED: 'extraction.completed',
  EXTRACTION_FAILED: 'extraction.failed',

  POST_UPDATED: 'post.updated',
  POST_HIDDEN: 'post.hidden',
  POST_RESTORED: 'post.restored',
  POST_DELETED: 'post.deleted',

  TAXONOMY_CREATED: 'taxonomy.created',
  TAXONOMY_UPDATED: 'taxonomy.updated',
  TAXONOMY_DELETED: 'taxonomy.deleted',

  CAMPAIGN_CREATED: 'campaign.created',
  CAMPAIGN_UPDATED: 'campaign.updated',
  CAMPAIGN_ARCHIVED: 'campaign.archived',
  CAMPAIGN_RESTORED: 'campaign.restored',
  CAMPAIGN_POSTS_LINKED: 'campaign.posts_linked',
  CAMPAIGN_POSTS_DECIDED: 'campaign.posts_decided',
  CAMPAIGN_URLS_QUEUED: 'campaign.urls_queued',
  CAMPAIGN_URLS_DECIDED: 'campaign.urls_decided',
  CAMPAIGN_REPORT_CREATED: 'campaign.report_created',
  CAMPAIGN_REPORT_UPDATED: 'campaign.report_updated',
  CAMPAIGN_REPORT_APPROVED: 'campaign.report_approved',
  CAMPAIGN_REPORT_DELETED: 'campaign.report_deleted',
  CAMPAIGN_SCHEDULE_CHANGED: 'campaign.schedule_changed',

  REPORT_EXPORTED: 'report.exported',
  LINKS_COPIED: 'report.links_copied',
  TEMPLATE_CREATED: 'template.created',
  TEMPLATE_UPDATED: 'template.updated',
  TEMPLATE_DELETED: 'template.deleted',

  SETTINGS_UPDATED: 'settings.updated',
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

// التسميات العربية للأفعال في ملف مشترك لأن مكوّنات العميل تحتاجها أيضاً
export { AUDIT_ACTION_LABELS } from './audit-labels';

export interface AuditActor {
  id?: string | null;
  email?: string | null;
  role?: Role | null;
}

export interface AuditEntry {
  action: AuditAction | string;
  entityType: string;
  entityId?: string | null;
  summary?: string | null;
  metadata?: Record<string, unknown> | null;
}

/** استخراج عنوان الطلب ومعرّف المتصفح من ترويسات الطلب */
/**
 * عنوان العميل من ترويسة الوكلاء — بالعدّ من آخرها لا أوّلها.
 *
 * ★ وهذا أثرُه أمنيّ لا تجميليّ.
 *
 *   `X-Forwarded-For` قائمةٌ يُضيف إليها كلّ وكيل عنوانَ من خاطبه.
 *   وأوّلُها هو ما أرسله العميل بنفسه — أي ما يكتبه المهاجم بيده. فمن
 *   قرأ `split(',')[0]` قرأ قيمةً يملكها خصمه:
 *
 *     • حدُّ محاولات الدخول لكلّ عنوان يسقط كلّه — يبدّل المهاجم
 *       الترويسة في كلّ طلب فلا يبلغ الحدّ أبداً، ويبقى حدُّ البريد
 *       وقفلُ الحساب وحدهما أمام تخمينٍ يطرق آلاف الحسابات.
 *
 *     • وسجلُّ التدقيق يحفظ عنواناً من اختيار الخصم، فيضيع أثرُه
 *       ويُحمَّل غيرُه ما لم يفعل.
 *
 *   والعدّ من الآخر يأخذ ما كتبه **وكيلُنا** لا ما كتبه الطالب: مع
 *   وكيلٍ واحد (Caddy) آخرُ القائمة هو العنوان كما رآه الوكيل. ولا
 *   يستطيع الطالب أن يزيد عناصرَ تُزيحه، لأنّ موضعه يُحسب من الذيل.
 *
 *   ويُضبط العدد بـ`TRUSTED_PROXY_HOPS`، وصفرٌ يُهمل الترويسة كلّها.
 */
export function clientIp(forwardedFor: string | null, directIp: string | null): string | null {
  const hops = env.TRUSTED_PROXY_HOPS;
  if (hops === 0) return directIp?.trim() || null;

  const chain = (forwardedFor ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (chain.length === 0) return directIp?.trim() || null;

  /*
   * أقصرُ من المتوقَّع يعني وكيلاً لم يُضف ترويسته — فيُؤخذ أوّلُها.
   *
   * ولا يُردّ الطلب: سلسلةٌ أقصر تعني خطأ إعداد عند المشغّل لا هجوماً،
   * وإسقاطُ كلّ طلبٍ عندها يُسقط الموقع على خطأ حرفٍ في ملفّ بيئة.
   */
  const index = Math.max(0, chain.length - hops);
  return chain[index] ?? chain[chain.length - 1] ?? null;
}

export async function requestMeta(): Promise<{ ipAddress: string | null; userAgent: string | null }> {
  try {
    const h = await headers();
    /*
     * و`x-real-ip` لا تُقرأ إلا بلا وكيل.
     *
     * هي ترويسةٌ يكتبها الوكيل عادةً، ولكنّها — كغيرها — يستطيع العميل
     * إرسالها. فمع وكيلٍ لا يكتبها تمرّ كما كتبها صاحبها، وتُبطل كلّ ما
     * سبق. والوكيل في هذا النشر يكتب `x-forwarded-for`، فهي المصدر.
     */
    const ipAddress = clientIp(
      h.get('x-forwarded-for'),
      env.TRUSTED_PROXY_HOPS === 0 ? h.get('x-real-ip') : null,
    );
    return { ipAddress, userAgent: h.get('user-agent')?.slice(0, 500) ?? null };
  } catch {
    return { ipAddress: null, userAgent: null };
  }
}

/**
 * تسجيل عملية حساسة. لا يُفشل العملية الأصلية أبداً إذا تعذّر التسجيل.
 */
export async function audit(actor: AuditActor | null, entry: AuditEntry): Promise<void> {
  try {
    const meta = await requestMeta();
    await prisma.auditLog.create({
      data: {
        userId: actor?.id ?? null,
        actorEmail: actor?.email ?? null,
        actorRole: actor?.role ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        summary: entry.summary ?? null,
        metadata: (entry.metadata ?? undefined) as never,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
    });
  } catch (error) {
    console.error('[audit] تعذّر تسجيل العملية:', error);
  }
}

/** تسجيل من خارج سياق الطلب (العامل الخلفي) */
export async function auditSystem(entry: AuditEntry): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        actorEmail: 'system',
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        summary: entry.summary ?? null,
        metadata: (entry.metadata ?? undefined) as never,
      },
    });
  } catch (error) {
    console.error('[audit] تعذّر تسجيل عملية النظام:', error);
  }
}
