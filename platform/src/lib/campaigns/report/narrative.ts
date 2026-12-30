import { changePercent, type KpiProgress } from '@/lib/domain/campaigns';
import { daysBetween, todayKey } from '@/lib/domain/time-zone';
import { formatDate, formatNumber, formatPercent } from '@/lib/utils';
import type { ReportNarrative, ReportSnapshot } from './types';

/**
 * النصّ الآلي: جملٌ بقواعد ثابتة من أرقام اللقطة، بلا نموذج.
 *
 * فالتقرير المجدول يخرج مقروءاً ولو لم يُضبط الذكاء الاصطناعي، وكلّ جملةٍ
 * فيه تُردّ إلى رقمٍ في الصفحة التالية.
 */

const originals = (value: number) => `المواد الأصلية ${formatNumber(value)}`;

function change(label: string, before: number | null, after: number | null): string | null {
  const percent = changePercent(before, after);
  if (percent === null) return null;
  if (Math.abs(percent) < 0.5) return `استقرّ ${label}`;
  return `${percent > 0 ? 'ارتفع' : 'انخفض'} ${label} بنسبة ${formatPercent(Math.abs(percent))}`;
}

function summary(data: ReportSnapshot): string {
  const { totals, campaign, period } = data;
  const lines = [`يغطي هذا التقرير حملة «${campaign.name}» من ${formatDate(period.from)} إلى ${formatDate(period.to)}.`];
  if (totals.posts === 0) {
    lines.push('لا منشورات معتمدة في هذه الفترة، فلا أرقام أداء تُعرض.');
    return lines.join('\n');
  }
  lines.push(
    `المنشورات المعتمدة: ${formatNumber(totals.posts)} (${originals(totals.originals)})، والحسابات المشاركة: ${formatNumber(totals.accounts)}، والمنصات: ${formatNumber(data.byPlatform.length)}.`,
  );
  if (totals.engagement !== null) {
    lines.push(
      `بلغ إجمالي التفاعل ${formatNumber(totals.engagement)}`
      + `${totals.views === null ? '، ولم تُعلن المنصات مشاهدات أيّ منشور' : `، والمشاهدات المعلنة ${formatNumber(totals.views)}`}.`,
    );
  }
  if (data.previous) {
    const parts = [
      change('عدد المنشورات', data.previous.totals.posts, totals.posts),
      change('التفاعل', data.previous.totals.engagement, totals.engagement),
    ].filter(Boolean);
    if (parts.length > 0) lines.push(`مقارنةً بالفترة السابقة بالطول نفسه: ${parts.join('، و')}.`);
  }
  const [account] = data.byAccount;
  if (account?.engagement) {
    lines.push(`أعلى الحسابات تفاعلاً «${account.name}» على ${account.platformName}: ${formatNumber(account.engagement)} تفاعلاً، وعدد منشوراته ${formatNumber(account.posts)}.`);
  }
  if (data.percent !== null) lines.push(`نسبة تحقّق أهداف الحملة حتى تاريخ التقرير: ${formatPercent(data.percent)}.`);
  return lines.join('\n');
}

/** المؤشر المتأخر عن زمن حملته بأكثر من عشر نقاط */
function behind(data: ReportSnapshot): { kpi: KpiProgress; elapsed: number }[] {
  const { startDate, endDate } = data.campaign;
  const day = todayKey(new Date(data.createdAt));
  if (day < startDate) return [];
  const elapsed = day > endDate ? 100 : (daysBetween(startDate, day) / daysBetween(startDate, endDate)) * 100;
  return data.kpis.filter((kpi) => kpi.percent !== null && kpi.percent < elapsed - 10).map((kpi) => ({ kpi, elapsed }));
}

function notes(data: ReportSnapshot): string {
  const lines = behind(data).map(({ kpi, elapsed }) =>
    `مؤشر «${kpi.label}» عند ${formatPercent(kpi.percent)} من هدفه بعد مضي ${formatPercent(elapsed)} من مدة الحملة.`);
  const overdue = data.tasks.filter((task) => task.overdue).length;
  const done = data.tasks.filter((task) => task.done).length;
  if (data.tasks.length > 0) {
    lines.push(`أُنجز ${formatNumber(done)} من أصل ${formatNumber(data.tasks.length)} من مهام الحملة${overdue > 0 ? `، والمتأخر عن موعده ${formatNumber(overdue)}` : ''}.`);
  }
  return lines.join('\n');
}

function recommendations(data: ReportSnapshot): string {
  const lines: string[] = [];
  const late = behind(data);
  if (late.length > 0) lines.push(`مراجعة خطة النشر أو المستهدف في: ${late.map(({ kpi }) => `«${kpi.label}»`).join('، ')}.`);
  const average = data.byPlatform
    .filter((row) => row.posts >= 3 && row.engagement !== null)
    .map((row) => ({ name: row.name, value: row.engagement! / row.posts }))
    .sort((a, b) => b.value - a.value);
  if (average.length > 1 && average[0]!.value > average.at(-1)!.value * 1.5) {
    lines.push(
      `متوسط تفاعل المنشور على ${average[0]!.name} (${formatNumber(Math.round(average[0]!.value))}) أعلى منه على ${average.at(-1)!.name} (${formatNumber(Math.round(average.at(-1)!.value))})؛ يُقترح إعطاؤه أولوية في النشر القادم.`,
    );
  }
  const ready = data.materials.filter((material) => material.status === 'جاهزة').length;
  if (ready > 0) lines.push(`نشر المواد الجاهزة التي لم تُنشر بعد، وعددها ${formatNumber(ready)}.`);
  if (data.tasks.some((task) => task.overdue)) lines.push('متابعة المهام المتأخرة مع المكلّفين بها وتحديد مواعيد جديدة لها.');
  return lines.join('\n');
}

export function autoNarrative(data: ReportSnapshot): ReportNarrative {
  const part = (text: string) => ({ text, source: 'auto' as const, ai: false });
  return { summary: part(summary(data)), notes: part(notes(data)), recommendations: part(recommendations(data)) };
}

/** بعد تحديث الأرقام: ما كتبه إنسانٌ يبقى، والآلي يُعاد من الأرقام الجديدة */
export function refreshNarrative(previous: ReportNarrative, data: ReportSnapshot): ReportNarrative {
  const auto = autoNarrative(data);
  return Object.fromEntries(
    (Object.keys(auto) as (keyof ReportNarrative)[]).map((key) => [key, previous[key].source === 'edited' ? previous[key] : auto[key]]),
  ) as ReportNarrative;
}
