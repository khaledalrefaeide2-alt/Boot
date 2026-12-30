import 'server-only';
import { sweepCampaignMatching } from './linking';
import { recordDailyMetrics } from './stats';
import { sweepCampaignUrls } from './urls';

export const CAMPAIGN_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

let running = false;

/**
 * دورة الحملات في العامل: الروابط المنتظرة، ثم الربط التلقائي، ثم قراءة اليوم.
 *
 * والترتيب مقصود: ما استُخرج للتوّ يدخل الفحص، وما دخل الفحص يدخل القراءة.
 * وكلّ خطوةٍ وحدها: عطبُ إحداها لا يوقف ما بعدها.
 */
export async function sweepCampaigns(): Promise<{ approved: number; pending: number; reports: number }> {
  const outcome = { approved: 0, pending: 0, reports: 0 };
  // جولةٌ أطول من الفاصل لا تُدركها التي بعدها
  if (running) return outcome;
  running = true;
  const step = async (name: string, run: () => Promise<void>) => {
    await run().catch((error: unknown) => console.error(`[campaigns] ${name}:`, error));
  };
  try {
    await step('الروابط المنتظرة', () => sweepCampaignUrls());
    await step('الربط التلقائي', async () => {
      const matched = await sweepCampaignMatching();
      outcome.approved = matched.approved;
      outcome.pending = matched.pending;
    });
    await step('قراءة اليوم', async () => void (await recordDailyMetrics()));
    await step('التقارير المجدولة', async () => {
      const { runDueSchedules } = await import('./report/schedule');
      outcome.reports = await runDueSchedules();
    });
  } finally {
    running = false;
  }
  return outcome;
}
