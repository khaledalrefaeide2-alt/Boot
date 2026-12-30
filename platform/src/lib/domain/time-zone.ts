/*
 * توقيت المنصة — دمشق، في موضعٍ واحد.
 *
 * ★ «اليوم» يبدأ عند منتصف الليل في دمشق، لا في غرينتش ولا في جهاز القارئ.
 *
 *   الخادم يعمل بتوقيت غرينتش، فكان ما يُنشر بين منتصف الليل والثالثة
 *   فجراً في دمشق يُحسب على اليوم السابق في الفلاتر والرسوم وجواب المساعد.
 *   ولو تُرك لكلّ شاشةٍ أن تحسب يومها لاختلف «أمس» بينها.
 *
 * والمنطقة باسمها لا بفارقٍ ثابت: سوريا على +٣ منذ أكتوبر ٢٠٢٢، وكانت قبلها
 * تبدّل بين +٢ و+٣ — وفي القاعدة منشوراتٌ من تلك السنوات.
 *
 * دوالّ خالصة بلا قاعدة، تُستعمل في الخادم والواجهة معاً، ويفحصها
 * `verify:timezone`.
 */

export const PLATFORM_TIME_ZONE = 'Asia/Damascus';

/** كما يُكتب للقارئ */
export const PLATFORM_TIME_LABEL = 'بتوقيت دمشق';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

const partsFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: PLATFORM_TIME_ZONE,
  calendar: 'gregory',
  numberingSystem: 'latn',
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
});

/*
 * فرقُ المنطقة عن غرينتش في لحظةٍ ما، محفوظاً لكلّ ساعة.
 *
 * `Intl` أبطأ من أن يُسأل عن كلّ منشورٍ في مسحٍ من مئة وخمسين ألفاً، والفرق
 * لا يتغيّر إلا على رأس ساعة — فساعةٌ واحدة تُسأل مرّةً واحدة.
 */
const offsets = new Map<number, number>();
const MAX_CACHED_HOURS = 100_000;

function offsetAt(time: number): number {
  const hour = Math.floor(time / HOUR_MS);
  const cached = offsets.get(hour);
  if (cached !== undefined) return cached;

  const start = hour * HOUR_MS;
  const part: Record<string, number> = {};
  for (const { type, value } of partsFormat.formatToParts(start)) part[type] = Number(value);
  const local = Date.UTC(part.year ?? 0, (part.month ?? 1) - 1, part.day ?? 1, part.hour ?? 0);

  if (offsets.size >= MAX_CACHED_HOURS) offsets.clear();
  offsets.set(hour, local - start);
  return local - start;
}

/** الساعة المحلّية مكتوبةً كأنها غرينتش — لا تُقرأ منها إلا الأجزاء */
function toLocal(date: Date): Date {
  return new Date(date.getTime() + offsetAt(date.getTime()));
}

/** يوم اللحظة: `YYYY-MM-DD` */
export function dayKey(date: Date): string {
  return toLocal(date).toISOString().slice(0, 10);
}

/** يوم اللحظة وساعتها: `YYYY-MM-DD HH:mm` */
export function dayTimeKey(date: Date): string {
  return toLocal(date).toISOString().slice(0, 16).replace('T', ' ');
}

export function todayKey(now: Date = new Date()): string {
  return dayKey(now);
}

/** يومٌ من الأسبوع (صفر للأحد) وساعةٌ من اليوم */
export function weekdayHour(date: Date): { weekday: number; hour: number } {
  const local = toLocal(date);
  return { weekday: local.getUTCDay(), hour: local.getUTCHours() };
}

/** منتصف ليل غرينتش لليوم المكتوب — لحساب الأيام ولأعمدة `@db.Date`، لا بدايةً له */
export function dayColumn(key: string): Date {
  return DAY_KEY.test(key) ? new Date(`${key}T00:00:00.000Z`) : new Date(Number.NaN);
}

export function shiftDay(key: string, days: number): string {
  return new Date(dayColumn(key).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** أوّل أيام الأسبوع — الأحد في التقويم المعتمد هنا */
export function weekStart(key: string): string {
  return shiftDay(key, -dayColumn(key).getUTCDay());
}

/**
 * أوّل لحظةٍ من اليوم.
 *
 * الفرق يُسأل عنه مرّتين: التبديل القديم كان يقع عند منتصف الليل نفسه، ففرقُ
 * ما قبله غير فرق ما بعده. واليومُ غير الصالح يعود `Invalid Date` كما يعيده
 * `new Date`، فيفحصه من يناديه بالفحص الذي عنده.
 */
export function startOfDay(key: string): Date {
  const midnight = dayColumn(key).getTime();
  if (Number.isNaN(midnight)) return new Date(Number.NaN);
  const guess = midnight - offsetAt(midnight);
  return new Date(midnight - offsetAt(guess));
}

/** آخر لحظةٍ من اليوم */
export function endOfDay(key: string): Date {
  const midnight = dayColumn(key).getTime();
  if (Number.isNaN(midnight)) return new Date(Number.NaN);
  return new Date(startOfDay(shiftDay(key, 1)).getTime() - 1);
}

/** قراءة عمود `DATE`: نظيرة `dayColumn` — مخزَّنٌ عند منتصف ليل غرينتش فلا يُزاح */
export function columnKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** عدد الأيام من يومٍ إلى يوم، بطرفيهما */
export function daysBetween(from: string, to: string): number {
  return Math.round((dayColumn(to).getTime() - dayColumn(from).getTime()) / DAY_MS) + 1;
}
