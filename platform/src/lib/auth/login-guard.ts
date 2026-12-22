import 'server-only';
import { cookies } from 'next/headers';
import { env, isProduction } from '@/lib/env';
import { DEVICE_COOKIE } from './cookies';
import { issueDeviceToken, verifyDeviceToken } from './device-token';
import { resetRateLimit, resetRateLimitPrefix } from '@/lib/rate-limit';

/** مدة ثقة الجهاز — سنة، وتتجدّد مع كلّ دخولٍ ناجح منه */
const DEVICE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/**
 * العنوان كما يُحسب عليه الحدّ.
 *
 * ★ في IPv6 يملك المشترك الواحد شبكةً كاملة (`/64`) لا عنواناً.
 *
 *   فهي 2^64 عنواناً يبدّل بينها كلّ طلب بلا كلفة، وكلّ حدٍّ «لكلّ عنوان»
 *   لا يبلغه أبداً. فيُحسب على الشبكة: أوّل أربع مجموعات. وعنوان IPv4
 *   المكتوب بصيغة IPv6 (`::ffff:1.2.3.4`) يعود إلى أصله.
 *
 * دالّة خالصة — تُفحص في `verify:hardening`.
 */
export function rateLimitAddress(ip: string | null): string {
  if (!ip) return 'unknown';
  const value = ip.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  const mapped = value.match(/^(?:0*:)*:?(?:ffff:)(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped?.[1]) return mapped[1];
  if (!value.includes(':')) return value;

  const [head = '', tail] = value.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const gap = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array<string>(gap).fill('0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

/** مفاتيح عدّادات الدخول — في موضعٍ واحد يقرؤه الدخول ومن يرفع الحجب */
export const loginKeys = {
  ip: (ip: string | null) => `login:ip:${rateLimitAddress(ip)}`,
  email: (email: string) => `login:email:${email}`,
  emailIp: (email: string, ip: string | null) => `login:email-ip:${email}:${rateLimitAddress(ip)}`,
  emailIpPrefix: (email: string) => `login:email-ip:${email}:`,
  device: (deviceId: string) => `login:device:${deviceId}`,
};

/** معرّف الجهاز الموثوق لهذا البريد في الطلب الحالي، أو null */
export async function trustedDeviceFor(email: string): Promise<string | null> {
  const value = (await cookies()).get(DEVICE_COOKIE)?.value;
  return verifyDeviceToken(value, email, env.SESSION_SECRET);
}

/** يُعلَّم المتصفّح جهازاً موثوقاً لهذا البريد بعد دخولٍ ناجح */
export async function rememberDevice(email: string): Promise<void> {
  (await cookies()).set(DEVICE_COOKIE, issueDeviceToken(email, env.SESSION_SECRET), {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: DEVICE_MAX_AGE_SECONDS,
  });
}

/**
 * رفع كلّ حجبٍ على دخول هذا البريد — عند تفعيل الحساب أو إعادة تعيين كلمته.
 *
 * عدّادات «البريد من عنوان» بعدد العناوين التي جُرّب منها، فتُمحى بالبادئة.
 */
export async function clearLoginLocks(email: string): Promise<void> {
  await resetRateLimit(loginKeys.email(email));
  await resetRateLimitPrefix(loginKeys.emailIpPrefix(email));
}
