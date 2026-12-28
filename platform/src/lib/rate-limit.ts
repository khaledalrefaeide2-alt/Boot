import 'server-only';
import { getRedis } from '@/lib/redis';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  /** أوّل طلبٍ يتجاوز الحدّ في هذه النافذة — ليُسجَّل الحجب مرّة لا ألفاً */
  firstBlock?: boolean;
}

/** ذاكرة احتياطية داخل العملية إذا تعذّر الوصول إلى Redis */
const memoryBuckets = new Map<string, { count: number; resetAt: number }>();

function memoryPeek(key: string, limit: number): RateLimitResult {
  const now = Date.now();
  const bucket = memoryBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    memoryBuckets.delete(key);
    return { allowed: true, remaining: limit, retryAfterSeconds: 0 };
  }
  return {
    allowed: bucket.count < limit,
    remaining: Math.max(0, limit - bucket.count),
    retryAfterSeconds: bucket.count >= limit ? Math.ceil((bucket.resetAt - now) / 1000) : 0,
  };
}

function memoryIncrement(key: string, windowSeconds: number): void {
  const now = Date.now();
  const bucket = memoryBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    memoryBuckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return;
  }
  bucket.count += 1;
}

/*
 * الزيادة والمهلة جملةٌ واحدة على الخادم.
 *
 * ★ كانتا أمرين: `INCR` ثمّ `EXPIRE` إن كان العدّ واحداً.
 *
 *   فإن انقطع الاتصال أو أُعيد تشغيل التطبيق بينهما بقي المفتاح بلا مهلة —
 *   عدّاداً لا يُمحى أبداً. ومفتاح «الدخول لهذا البريد» بلا مهلة يعني
 *   صاحبه محجوباً إلى الأبد، ولا يرفعه إلا من يدخل Redis بيده.
 *
 *   والنصّ هنا يجعلها ذرّية، ويُصلح فوق ذلك أيّ مفتاحٍ قديم بقي بلا مهلة:
 *   كلّ زيادة تفحص المهلة وتضعها إن غابت.
 */
const INCR_WITH_TTL = `
local count = redis.call('INCR', KEYS[1])
if redis.call('TTL', KEYS[1]) < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return count
`;

async function incrementWithTtl(redisKey: string, windowSeconds: number): Promise<number> {
  const result = await getRedis().eval(INCR_WITH_TTL, 1, redisKey, String(windowSeconds));
  return Number(result);
}

/**
 * فحص وزيادة معاً — للعمليات التي يُحسب فيها كل طلب، مثل حد العمليات
 * المغيّرة وحد التصدير، حيث الطلب نفسه هو المورد المستهلك لا فشله.
 */
export async function rateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const redisKey = `rl:${key}`;
  try {
    const count = await incrementWithTtl(redisKey, windowSeconds);
    const ttl = count > limit ? await getRedis().ttl(redisKey) : 0;
    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      retryAfterSeconds: ttl > 0 ? ttl : 0,
      firstBlock: count === limit + 1,
    };
  } catch {
    memoryIncrement(key, windowSeconds);
    const count = memoryBuckets.get(key)?.count ?? 1;
    return {
      ...memoryPeek(key, limit),
      // الطلب نفسه محسوبٌ قبل السؤال، فالمساواة بالحدّ تعني «آخر المسموح»
      allowed: count <= limit,
      firstBlock: count === limit + 1,
    };
  }
}

/* حجزُ عددٍ دفعةً واحدة: كلُّه أو لا شيء، والقرار والزيادة جملةٌ واحدة */
const RESERVE = `
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
local amount = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
if used + amount > limit then return {0, math.max(0, limit - used)} end
redis.call('INCRBY', KEYS[1], amount)
if redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[3]) end
return {1, limit - used - amount}
`;

/**
 * حجزُ حصّةٍ قبل العمل — للتشغيل الجماعي.
 *
 * كان المتبقّي يُقرأ ثمّ يُزاد العدّاد عمليةً عملية بعد كلّ إنشاء، فدفعتان
 * متزامنتان تقرآن المتبقّي نفسه وتنفقانه مرّتين — وكلّ عملية رصيدٌ يُدفع.
 */
export async function reserveQuota(
  key: string,
  amount: number,
  limit: number,
  windowSeconds: number,
): Promise<{ allowed: boolean; remaining: number }> {
  try {
    const [ok, remaining] = (await getRedis().eval(
      RESERVE,
      1,
      `rl:${key}`,
      String(amount),
      String(limit),
      String(windowSeconds),
    )) as [number, number];
    return { allowed: ok === 1, remaining };
  } catch {
    const used = limit - memoryPeek(key, limit).remaining;
    if (used + amount > limit) return { allowed: false, remaining: Math.max(0, limit - used) };
    for (let i = 0; i < amount; i += 1) memoryIncrement(key, windowSeconds);
    return { allowed: true, remaining: limit - used - amount };
  }
}

/** ردُّ ما حُجز ولم يُستعمل */
export async function refundQuota(key: string, amount: number): Promise<void> {
  if (amount <= 0) return;
  const bucket = memoryBuckets.get(key);
  if (bucket) bucket.count = Math.max(0, bucket.count - amount);
  try {
    await getRedis().eval(
      "if redis.call('EXISTS', KEYS[1]) == 1 then return redis.call('DECRBY', KEYS[1], ARGV[1]) end return 0",
      1,
      `rl:${key}`,
      String(amount),
    );
  } catch {
    // الذاكرة رُدّت أعلاه
  }
}

/** إعادة تعيين عدّاد — يمسح المخزنين معاً دائماً */
export async function resetRateLimit(key: string): Promise<void> {
  memoryBuckets.delete(key);
  try {
    await getRedis().del(`rl:${key}`);
  } catch {
    // الذاكرة نُظّفت أعلاه
  }
}

/** محارف أنماط Redis تُهرَّب — البريد قد يحمل `*` أو `?` نظاماً */
function escapeGlob(value: string): string {
  return value.replace(/[*?[\]\\]/g, '\\$&');
}

/**
 * إعادة تعيين كلّ عدّادٍ يبدأ مفتاحه بهذه البادئة.
 *
 * لعدّادات «البريد من هذا العنوان»: عددها بعدد العناوين التي جُرّب منها،
 * ولا يُعرف أيّها حين يرفع المدير الحجب عن مستخدم.
 */
export async function resetRateLimitPrefix(prefix: string): Promise<void> {
  for (const key of [...memoryBuckets.keys()]) {
    if (key.startsWith(prefix)) memoryBuckets.delete(key);
  }
  try {
    const redis = getRedis();
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `rl:${escapeGlob(prefix)}*`, 'COUNT', 200);
      cursor = next;
      if (keys.length > 0) await redis.del(...keys);
    } while (cursor !== '0');
  } catch {
    // الذاكرة نُظّفت أعلاه
  }
}

/**
 * حدود العمليات الحساسة.
 * حدود الدخول تحسب المحاولات الفاشلة وحدها، ولذلك جُعلت أوسع: المستخدم
 * الذي يتذكر كلمة مروره لا يقترب منها إطلاقاً، ومن يخمّنها يُحجب سريعاً.
 */
export const RATE_LIMITS = {
  LOGIN_PER_IP: { limit: 50, window: 15 * 60 },
  /*
   * ★ حدّ البريد وحده كان عشراً، وكان يكفي لقفل أيّ حسابٍ عن بُعد.
   *
   *   عشر محاولاتٍ خاطئة من أيّ مكان — ولو من عشرة عناوين — كانت تحجب
   *   صاحب الحساب **وهو يُدخل كلمته الصحيحة**، والمالكُ أوّلهم. ويُجدَّد
   *   الحجب كلّ ربع ساعة بعشر محاولات أخرى، بلا جلسة ولا صلاحية.
   *
   *   فصار الحدّ ثلاث طبقات:
   *   - البريد من العنوان نفسه: عشر — يوقف من يخمّن من مكانٍ واحد.
   *   - البريد من كلّ مكان: ثلاثون — يوقف التخمين الموزَّع.
   *   - والجهاز الموثوق (دخل منه صاحب الحساب قبلاً) لا يمسّه الحدّان،
   *     وله عدّاده الخاص. فلا يستطيع خصمٌ أن يحجب موظّفاً عن متصفّحه.
   */
  LOGIN_PER_EMAIL_IP: { limit: 10, window: 15 * 60 },
  LOGIN_PER_EMAIL: { limit: 30, window: 15 * 60 },
  LOGIN_PER_DEVICE: { limit: 10, window: 15 * 60 },
  /* تخمين كلمة المرور الحالية من جلسةٍ مسروقة — يُحصى الفشل وحده */
  PASSWORD_CHANGE: { limit: 5, window: 15 * 60 },
  PASSWORD_RESET: { limit: 5, window: 60 * 60 },
  /*
   * السقف هنا احتياطيّ فقط: الرقم الفعليّ يُقرأ من الإعداد
   * extraction.hourlyLimit (و0 = بلا سقف). والمستعمَل من هذا المدخل هو
   * النافذة: طول الساعة التي يُحسب العدّ ضمنها.
   */
  EXTRACTION_RUN: { limit: 30, window: 60 * 60 },
  EXPORT: { limit: 20, window: 60 * 60 },
  /* نسخ كلّ الروابط: يُضغط مراراً أثناء العمل، وصفُّه رابطٌ لا منشورٌ كامل */
  LINKS: { limit: 60, window: 60 * 60 },
  /* المساعد يستهلك رصيداً خارجياً بكل سؤال، فالحدّ عليه أضيق من حدّ التعديل */
  ASSISTANT: { limit: 40, window: 60 * 60 },
  MUTATION: { limit: 240, window: 60 },
} as const;
