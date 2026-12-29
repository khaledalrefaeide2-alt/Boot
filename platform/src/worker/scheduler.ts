import 'server-only';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { isRedisReady } from '@/lib/redis';
import { queuedExtractionRunIds } from '@/lib/queue';
import type { Prisma } from '@/generated/prisma';
import { createExtractionRun, ExtractionError } from '@/lib/extraction/service';

/**
 * تحرير العمليات العالقة.
 *
 * عملية تبقى «قيد الانتظار» أو «قيد التنفيذ» إلى الأبد تقفل حسابها كلياً:
 * التشغيل اليدوي يُرفض لوجود «عملية قائمة»، والجدولة تتخطّى الحساب للسبب
 * نفسه. يحدث ذلك إذا توقف العامل في منتصف تشغيل أو أُعيد تشغيل الحاوية.
 * لذلك تُنهى كل عملية تجاوزت ضعف مهلة Apify بحالة «فشل»، فيعود الحساب
 * قابلاً للاستخراج من تلقاء نفسه.
 *
 * ★ والمنتظرُ دوره ليس عالقاً.
 *
 *   كان العمر يُقاس من الإنشاء لكلّ عملية. فطابورٌ من مئة عملية — أو عاملٌ عاد
 *   بعد توقّف — يُعلَن أكثره «فاشلاً» وهو في الطابور، فتُجدول لحساباته عملياتٌ
 *   بديلة ثم تُنفَّذ الأصلية أيضاً: سحبٌ مدفوع مرّتين. فما دام له مكانٌ في
 *   الطابور يُترك، والجاري يُقاس عمره من بدئه.
 */
export function staleRunWhere(cutoff: Date, queued: string[] | null): Prisma.ExtractionRunWhereInput {
  const old = { lt: cutoff };
  return {
    OR: [
      { status: 'RUNNING', OR: [{ startedAt: old }, { startedAt: null, createdAt: old }] },
      // طابورٌ لا يُسأل الآن لا يُحكم على من فيه
      ...(queued ? [{ status: 'PENDING' as const, createdAt: old, id: { notIn: queued } }] : []),
    ],
  };
}

export async function releaseStaleRuns(): Promise<number> {
  const cutoff = new Date(Date.now() - env.APIFY_RUN_TIMEOUT_SECONDS * 2 * 1000);
  const { count } = await prisma.extractionRun.updateMany({
    where: staleRunWhere(cutoff, await queuedExtractionRunIds()),
    data: {
      status: 'FAILED',
      finishedAt: new Date(),
      errorMessage: 'انتهت مهلة العملية دون نتيجة — رُبما توقف العامل الخلفي أثناء التنفيذ',
    },
  });
  if (count > 0) console.log(`[scheduler] حُرّرت ${count} عملية عالقة`);
  return count;
}

/**
 * كم عملية قائمة نسمح بها قبل أن نجدول المزيد.
 *
 * ضعف التزامن: واحدة تعمل وأخرى تليها لكل خانة. وما زاد لا يُسرّع شيئاً —
 * ينتظر في الطابور حتى يتجاوز مهلة «العالق» فيُحسب فاشلاً وهو لم يبدأ،
 * ثم يُجدول ثانيةً. أربعون حساباً حُوّلت إلى «تلقائي» معاً كانت تصير
 * ثمانين عملية مدفوعة.
 */
const MAX_IN_FLIGHT = Number(process.env.WORKER_CONCURRENCY ?? 2) * 2;

/**
 * نقرأ من المستحقين أكثر ممّا نشغّل.
 *
 * الحساب الذي يُرفض تشغيله (منصة بلا مشغّل مثلاً) لا يُنشئ محاولة، فيبقى
 * أول القائمة في كل دورة. ولو قرأنا بعدد الخانات وحدها لاحتلّها أربعة
 * حسابات من هذا النوع، ولم يصل الدور إلى أحد بعدها.
 */
const CANDIDATES = 500;

/**
 * الحسابات المستحقة الآن، الأقدم استحقاقاً أولاً.
 *
 * ★ المدة تُقاس من آخر **محاولة** مجدولة لا من آخر نجاح.
 *
 *   `lastExtractedAt` لا يتحرّك عند الفشل ولا عند «لا نتائج». فلو قيست
 *   المدة منه وحده لبقي الحساب المتعثر مستحقاً إلى الأبد، وشُغِّل كل
 *   دقيقة بدل كل ست ساعات — وكل تشغيل مدفوع. و«كل ٦ ساعات» وعدٌ بالكلفة
 *   قبل أن تكون وعداً بالحداثة.
 *
 * ★ والاستحقاق يُحسب في القاعدة لا بعد القراءة.
 *
 *   قراءة خمسين ثم تصفيتها تعني أن الحساب الحادي والخمسين قد لا يصل
 *   دوره أبداً ما دامت الخمسون الأولى تملأ الدفعة وهي غير مستحقة.
 */
export async function findDueAccounts(
  db: Pick<typeof prisma, '$queryRaw'>,
  limit: number,
): Promise<{ id: string; name: string; extractionIntervalMinutes: number }[]> {
  return db.$queryRaw`
    SELECT a."id", a."name", a."extractionIntervalMinutes"
    FROM "accounts" a
    JOIN "platforms" p ON p."id" = a."platformId" AND p."status" = 'ACTIVE'
    LEFT JOIN LATERAL (
      SELECT max(r."createdAt") FILTER (WHERE r."trigger" = 'SCHEDULED') AS "lastAttempt",
             count(*) FILTER (WHERE r."status" IN ('PENDING', 'RUNNING')) AS "open"
      FROM "extraction_runs" r
      WHERE r."accountId" = a."id"
    ) runs ON true
    CROSS JOIN LATERAL (
      SELECT GREATEST(a."lastExtractedAt", runs."lastAttempt")
             + a."extractionIntervalMinutes" * interval '1 minute' AS "at"
    ) due
    WHERE a."isActive"
      AND a."status" = 'ACTIVE'
      AND a."extractionIntervalMinutes" > 0
      AND runs."open" = 0
      AND (due."at" IS NULL OR due."at" <= (now() AT TIME ZONE 'UTC'))
    ORDER BY due."at" ASC NULLS FIRST, a."id" ASC
    LIMIT ${limit}
  `;
}

/**
 * الجدولة التلقائية للاستخراج — تعمل كل دقيقة.
 * تكرار = 0 يعني تشغيل يدوي فقط.
 */
export async function scheduleDueAccounts(): Promise<number> {
  // قبل الجدولة نحرّر العالق، وإلا بقيت حساباته متخطّاة إلى الأبد
  await releaseStaleRuns();

  /*
   * بلا طابور لا جدولة: العملية التي لا تدخل الطابور تُسجَّل فاشلة، فتُحسب
   * محاولة وتؤخّر الحساب مدّته كاملة بسبب انقطاع دام دقيقة.
   */
  if (!(await isRedisReady())) return 0;

  const inFlight = await prisma.extractionRun.count({
    where: { status: { in: ['PENDING', 'RUNNING'] } },
  });
  const slots = MAX_IN_FLIGHT - inFlight;
  if (slots <= 0) return 0;

  let queued = 0;

  for (const account of await findDueAccounts(prisma, CANDIDATES)) {
    if (queued >= slots) break;
    try {
      await createExtractionRun({ accountId: account.id, trigger: 'SCHEDULED' });
      await prisma.account.update({
        where: { id: account.id },
        data: {
          nextRunAt: new Date(Date.now() + account.extractionIntervalMinutes * 60_000),
        },
      });
      queued += 1;
    } catch (error) {
      // حساب واحد متعثر لا يوقف جدولة البقية
      if (!(error instanceof ExtractionError)) {
        console.error(`[scheduler] تعذّرت جدولة الحساب ${account.name}:`, error);
      }
    }
  }

  return queued;
}
