import 'server-only';
import { prisma } from '@/lib/db';
import { AUDIT_ACTIONS, auditSystem } from '@/lib/audit';
import { scopeOfUser } from '@/lib/auth/account-scope';
import { campaignDays, REPORT_TYPE, reportPeriod } from '@/lib/domain/campaigns';
import { dayKey, shiftDay, startOfDay, todayKey, weekdayHour } from '@/lib/domain/time-zone';
import { notify } from '@/lib/notifications';
import { createReport } from './service';

/**
 * التقارير المجدولة: مسودةٌ في موعدها وتنبيهٌ لصاحبها.
 *
 * ولا تُعتمد وحدها ولا تُرسل خارج المنصة: الاعتماد توقيع إنسان.
 */
export interface ScheduleRule {
  type: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  hour: number;
  weekday: number;
  monthDay: number;
}

/** أوّل موعدٍ بعد اللحظة، والساعة بتوقيت دمشق */
export function nextRun(rule: ScheduleRule, after: Date): Date {
  for (let day = dayKey(after), index = 0; index < 63; day = shiftDay(day, 1), index += 1) {
    const start = startOfDay(day);
    const matches = rule.type === 'DAILY'
      || (rule.type === 'WEEKLY' ? weekdayHour(start).weekday === rule.weekday : Number(day.slice(8)) === rule.monthDay);
    const at = new Date(start.getTime() + rule.hour * 60 * 60 * 1000);
    if (matches && at > after) return at;
  }
  throw new Error('لا موعد لهذه الجدولة');
}

/** يومٌ في آخر فترةٍ اكتملت: أمس، أو الأسبوع الماضي، أو الشهر الماضي */
export function completedAnchor(type: ScheduleRule['type'], today: string): string {
  if (type === 'DAILY') return shiftDay(today, -1);
  if (type === 'WEEKLY') return shiftDay(today, -7);
  return shiftDay(`${today.slice(0, 7)}-01`, -1);
}

export async function runDueSchedules(now: Date = new Date()): Promise<number> {
  const due = await prisma.campaignReportSchedule.findMany({
    where: { isEnabled: true, nextRunAt: { lte: now }, campaign: { archivedAt: null } },
    include: { campaign: { include: { accounts: { select: { accountId: true, role: true } } } } },
    take: 50,
  });
  let created = 0;
  for (const { campaign, ...schedule } of due) {
    const rule = schedule as typeof schedule & { type: ScheduleRule['type'] };
    // الموعد التالي يُكتب قبل العمل وبشرط القديم: عاملان لا يُنشئان تقريرين
    const { count } = await prisma.campaignReportSchedule.updateMany({
      where: { id: schedule.id, nextRunAt: schedule.nextRunAt }, data: { nextRunAt: nextRun(rule, now), lastRunAt: now },
    });
    if (count === 0) continue;
    const anchor = completedAnchor(rule.type, todayKey(now));
    if (!reportPeriod(rule.type, anchor, campaignDays(campaign))) continue;
    try {
      const report = await createReport({
        campaign, actorId: null, input: { type: rule.type, anchor, platformIds: [], accountIds: [], title: null },
        scope: schedule.createdById ? await scopeOfUser(schedule.createdById) : null,
      });
      created += 1;
      await auditSystem({
        action: AUDIT_ACTIONS.CAMPAIGN_REPORT_CREATED, entityType: 'campaign', entityId: campaign.id,
        summary: `تقرير ${REPORT_TYPE[rule.type]} مجدول لحملة «${campaign.name}»`, metadata: { reportId: report.id },
      });
      for (const userId of new Set([schedule.createdById, campaign.managerId].flatMap((id) => id ?? []))) {
        await notify({
          type: 'CAMPAIGN', title: `تقرير ${REPORT_TYPE[rule.type]} جاهز للمراجعة`, body: `حملة «${campaign.name}» — مسودة تنتظر الاعتماد`,
          link: `/campaigns/${campaign.id}/reports/${report.id}`, entityType: 'campaign', entityId: campaign.id, userId,
        });
      }
    } catch (error) {
      console.error(`[campaigns] تعذّر التقرير المجدول ${schedule.id}:`, error);
    }
  }
  return created;
}
