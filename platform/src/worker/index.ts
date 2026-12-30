import 'dotenv/config';
import { writeFile } from 'node:fs/promises';
import { Worker, type Job } from 'bullmq';
import { bullConnection, isRedisReady } from '@/lib/redis';
import {
  QUEUE_NAMES,
  type AnalysisJobData,
  type ExtractionJobData,
  type MaintenanceJobData,
} from '@/lib/queue';
import { executeExtractionRun } from '@/lib/extraction/service';
import { executeAnalysisRun } from '@/lib/analysis/run';
import { SWEEP_INTERVAL_MS, sweepAutoAnalysis } from '@/lib/analysis/auto';
import { INDEX_SWEEP_INTERVAL_MS, sweepIndexing } from '@/lib/assistant/indexer';
import { STORY_SWEEP_INTERVAL_MS, sweepStories } from '@/lib/analysis/stories';
import { MEDIA_SWEEP_INTERVAL_MS, sweepMedia } from '@/lib/media/sweep';
import { getIndexSettings, getMediaSettings, getStorySettings } from '@/lib/settings';
import { purgeExpiredSessions } from '@/lib/auth/session';
import { rebuildAllDailyStats } from '@/lib/stats';
import { pruneStore } from '@/lib/media/prune';
import { CAMPAIGN_SWEEP_INTERVAL_MS, sweepCampaigns } from '@/lib/campaigns/sweep';
import { scheduleDueAccounts } from './scheduler';

/**
 * العامل الخلفي — عملية مستقلة عن تطبيق الويب.
 * التشغيل: npm run worker
 */

const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY ?? 2);

const extractionWorker = new Worker<ExtractionJobData>(
  QUEUE_NAMES.EXTRACTION,
  async (job: Job<ExtractionJobData>) => {
    console.log(`[worker] تنفيذ عملية استخراج ${job.data.runId} (محاولة ${job.attemptsMade + 1})`);
    await executeExtractionRun(job.data.runId, { retry: job.attemptsMade > 0 });
  },
  {
    connection: bullConnection,
    concurrency: CONCURRENCY,
    // التشغيل قد يطول — نمنع اعتبار المهمة معلّقة قبل أوانها
    lockDuration: 20 * 60 * 1000,
  },
);

const maintenanceWorker = new Worker<MaintenanceJobData>(
  QUEUE_NAMES.MAINTENANCE,
  async (job: Job<MaintenanceJobData>) => {
    switch (job.data.task) {
      case 'purge-sessions': {
        const count = await purgeExpiredSessions();
        console.log(`[worker] حُذفت ${count} جلسة منتهية`);
        break;
      }
      case 'rebuild-daily-stats': {
        const result = await rebuildAllDailyStats();
        console.log(
          `[worker] أُعيد بناء الإحصاءات: ${result.accounts} حساباً و${result.platforms} منصة`,
        );
        break;
      }
      case 'schedule-due-accounts': {
        const queued = await scheduleDueAccounts();
        if (queued > 0) console.log(`[worker] جُدولت ${queued} عملية استخراج تلقائية`);
        break;
      }
    }
  },
  { connection: bullConnection, concurrency: 1 },
);

/*
 * عامل التحليل — تزامن واحد مهما بلغ WORKER_CONCURRENCY.
 *
 * الجولة نفسها متسلسلة داخلياً، وتشغيل جولتين معاً يضاعف الضغط على حدّ
 * الطلبات لدى المزوّد فتفشل الاثنتان. والجولة الواحدة هي القاعدة أصلاً:
 * طبقة الإنشاء تمنع الثانية.
 */
const analysisWorker = new Worker<AnalysisJobData>(
  QUEUE_NAMES.ANALYSIS,
  async (job: Job<AnalysisJobData>) => {
    console.log(`[worker] تنفيذ جولة تحليل ${job.data.runId}`);
    await executeAnalysisRun(job.data.runId);
  },
  {
    connection: bullConnection,
    concurrency: 1,
    // جولة من آلاف المنشورات تمتدّ ساعة — القفل يجب أن يتجاوزها
    lockDuration: 90 * 60 * 1000,
  },
);

extractionWorker.on('failed', (job, error) => {
  console.error(`[worker] فشلت المهمة ${job?.id}:`, error.message);
});

extractionWorker.on('completed', (job) => {
  console.log(`[worker] اكتملت المهمة ${job.id}`);
});

maintenanceWorker.on('failed', (job, error) => {
  console.error(`[worker] فشلت مهمة الصيانة ${job?.id}:`, error.message);
});

analysisWorker.on('failed', (job, error) => {
  console.error(`[worker] فشلت جولة التحليل ${job?.id}:`, error.message);
});

/** نبضة يقرؤها فحص الصحّة في docker-compose.prod.yml — حاويةٌ قائمة لا تعني عاملاً يعمل */
const HEARTBEAT_FILE = '/tmp/worker-alive';
async function heartbeat(): Promise<void> {
  if (await isRedisReady()) await writeFile(HEARTBEAT_FILE, '').catch(() => undefined);
}
void heartbeat();
const heartbeatTimer = setInterval(() => void heartbeat(), 30_000);

/** فحص دوري للحسابات المستحقة للاستخراج التلقائي وتنظيف الجلسات */
const SCHEDULER_INTERVAL_MS = 60_000;
const schedulerTimer = setInterval(() => {
  void scheduleDueAccounts().catch((error) => {
    console.error('[worker] فشل جدولة الحسابات المستحقة:', error);
  });
}, SCHEDULER_INTERVAL_MS);

/*
 * مكنسة التصنيف التلقائي.
 *
 * التصنيف لا ينتظر أحداً يفتح شاشة: كل بضع دقائق تُلتقط المنشورات التي
 * بلا تصنيف وتُسلَّم إلى جولة. والدورة التي لا تجد شيئاً — أو تجد جولةً
 * قائمة — تصمت ولا تكتب في السجلّ: مكنسةٌ تعمل كل خمس دقائق تُغرق السجلّ
 * بما لا يُقرأ، فيضيع فيه العطب الحقيقي حين يقع.
 */
const sweepTimer = setInterval(() => {
  void sweepAutoAnalysis().then((outcome) => {
    if (outcome.swept) {
      console.log(
        `[worker] تصنيف تلقائي: بدأت جولة لـ${outcome.total} منشوراً (بانتظار التصنيف ${outcome.pending})`,
      );
    }
  });
}, SWEEP_INTERVAL_MS);

/*
 * مكنسة الفهرسة الدلالية.
 *
 * المساعد يقرأ نصوص المنشورات عبر المتّجهات وحدها، فبلا فهرسة يرى الأرقام
 * ولا يقرأ نصّاً — ويجيب عن «أهمّ المنشورات» بأن لا بيانات.
 *
 * ودورتها أقصر من دورة التصنيف لأنها أرخص بكثير: نموذج التضمين جزءٌ من
 * ثمن نموذج المحادثة، والمقاطع تُرسَل دفعةً واحدة لا واحداً واحداً.
 */
const indexTimer = setInterval(() => {
  void getIndexSettings()
    .then((settings) => {
      if (!settings.auto) return null;
      return sweepIndexing({ batch: settings.batch, dailyCap: settings.dailyCap });
    })
    .then((outcome) => {
      if (outcome?.swept) {
        console.log(
          `[worker] فهرسة دلالية: ${outcome.processed} منشوراً و${outcome.inserted} مقطعاً — بقي ${outcome.remaining}`,
        );
      }
    })
    .catch(() => undefined);
}, INDEX_SWEEP_INTERVAL_MS);

/*
 * مكنسة تجميع الأحداث.
 *
 * تقرأ المتّجهات التي بنتها مكنسة الفهرسة ولا تُنشئ غيرها — فلا نداء على
 * المزوّد ولا كلفة فوق ما دُفع. ودورتها بعد دورة الفهرسة في الطول لأنها
 * تعمل على ما فهرسته: أسرعُ منها لا يجد جديداً.
 */
const storyTimer = setInterval(() => {
  void getStorySettings()
    .then((settings) => {
      if (!settings.auto) return null;
      return sweepStories({
        batch: settings.batch,
        threshold: settings.threshold,
        windowDays: settings.windowDays,
      });
    })
    .then((outcome) => {
      if (outcome?.swept) {
        console.log(
          `[worker] تجميع الأحداث: أُسند ${outcome.assigned} منشوراً وفُتح ${outcome.created} حدثاً — بقي ${outcome.remaining}`,
        );
      }
    })
    .catch(() => undefined);
}, STORY_SWEEP_INTERVAL_MS);

/*
 * مكنسة حفظ الصور.
 *
 * أقصر المكانس دورةً لأنّ ما تلاحقه يموت: رابط الصورة على المنصات موقَّع
 * ويعيش ساعات، فالمنشور الذي يُستورد الآن تُنقذ صورته الآن أو لا تُنقذ
 * أبداً. وبقيّة المكانس تعمل على نصٍّ مخزَّن عندنا لا يذهب.
 */
const mediaCacheTimer = setInterval(() => {
  void getMediaSettings()
    .then((settings) => {
      if (!settings.auto) return null;
      return sweepMedia({ batch: settings.batch, maxAttempts: settings.maxAttempts });
    })
    .then((outcome) => {
      if (outcome?.swept) {
        console.log(
          `[worker] حفظ الصور: ${outcome.stored} مصغّرة · ${outcome.gone} رابطاً ميتاً · ${outcome.retry} تُعاد — بقي ${outcome.remaining}`,
        );
      }
      if (outcome?.avatars) {
        const a = outcome.avatars;
        console.log(
          `[worker] صور الحسابات: ${a.stored} حُفظت · ${a.gone} رابطاً ميتاً · ${a.retry} تُعاد`,
        );
      }
    })
    .catch(() => undefined);
}, MEDIA_SWEEP_INTERVAL_MS);

const SESSION_PURGE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const purgeTimer = setInterval(() => {
  void purgeExpiredSessions().catch(() => undefined);
}, SESSION_PURGE_INTERVAL_MS);

/*
 * تنظيف مخزن المصغّرات.
 *
 * المخزن ينمو مع كل استخراج ولا ينقص من تلقاء نفسه، وقرصُ الخادم محدود.
 * فيُقلَّم إلى سقفه كل ستّ ساعات، والأقدمُ وصولاً يُحذف أولاً — والحذف لا
 * يفقد شيئاً لا رجعة فيه: تُعاد الصورة إن كان رابطها حيّاً، وإلا فقد كان
 * ميتاً أصلاً.
 */
const MEDIA_PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const mediaCapBytes = Number(process.env.MEDIA_MAX_MB ?? '2048') * 1024 * 1024;
const mediaTimer = setInterval(() => {
  void getMediaSettings()
    .then((settings) => pruneStore(mediaCapBytes, settings.maxAttempts))
    .then(({ orphans, evicted, bytes }) => {
      const size = Math.round(bytes / 1048576);
      if (orphans > 0) {
        console.log(`[worker] نُظّف المخزن: حُذف ${orphans} ملفاً يتيماً، وبقي ${size} ميجابايت`);
      }
      /*
       * إخراج الحيّ يُعلَن تحذيراً لا سطراً عادياً.
       *
       * حذفُ اليتيم تنظيف، وحذفُ المستعمَل فقدٌ في الأرشيف: صورة كانت
       * تُعرض أمس صارت «تعذّر عرض الوسائط» اليوم. والعلاج رفع MEDIA_MAX_MB
       * لا الاعتياد على السطر.
       */
      if (evicted > 0) {
        console.warn(
          `[worker] ⚠ بلغ مخزن الصور سقفه (${Math.round(mediaCapBytes / 1048576)} ميجابايت): أُخرجت ${evicted} مصغّرة مستعمَلة. ارفع MEDIA_MAX_MB وإلا فقد الأرشيف صوره تدريجياً.`,
        );
      }
    })
    .catch(() => undefined);
}, MEDIA_PRUNE_INTERVAL_MS);

/*
 * دورة الحملات: الروابط المنتظرة، والربط التلقائي، وقراءة اليوم، والتقارير
 * المجدولة. والفحص تزايدي، فالدورة التي لا جديد فيها استعلامٌ واحد لكلّ حملة.
 */
const campaignTimer = setInterval(() => {
  void sweepCampaigns().then(({ approved, pending, reports }) => {
    if (approved + pending + reports > 0) {
      console.log(`[worker] الحملات: رُبط ${approved} منشوراً و${pending} للمراجعة، وأُعدّ ${reports} تقريراً`);
    }
  });
}, CAMPAIGN_SWEEP_INTERVAL_MS);

console.log('');
console.log('  ⚙️  عامل المهام الخلفية يعمل');
console.log(`  📥 طابور الاستخراج — تزامن ${CONCURRENCY}`);
console.log('  🧠 طابور التحليل — جولة واحدة في الوقت الواحد');
console.log(`  🤖 مكنسة التصنيف التلقائي كل ${SWEEP_INTERVAL_MS / 60000} دقائق`);
console.log(`  🔎 مكنسة الفهرسة الدلالية كل ${INDEX_SWEEP_INTERVAL_MS / 60000} دقائق`);
console.log(`  🧩 مكنسة تجميع الأحداث كل ${STORY_SWEEP_INTERVAL_MS / 60000} دقائق`);
console.log(`  🖼️  مكنسة حفظ الصور كل ${MEDIA_SWEEP_INTERVAL_MS / 60000} دقائق`);
console.log(`  📣 دورة الحملات كل ${CAMPAIGN_SWEEP_INTERVAL_MS / 60000} دقائق`);
console.log('  🕒 فحص الجدولة كل دقيقة');
console.log('');

async function shutdown(signal: string): Promise<void> {
  console.log(`\n[worker] إيقاف بأمان بعد إشارة ${signal}…`);
  clearInterval(heartbeatTimer);
  clearInterval(schedulerTimer);
  clearInterval(sweepTimer);
  clearInterval(indexTimer);
  clearInterval(storyTimer);
  clearInterval(mediaCacheTimer);
  clearInterval(purgeTimer);
  clearInterval(mediaTimer);
  clearInterval(campaignTimer);
  await Promise.allSettled([
    extractionWorker.close(),
    maintenanceWorker.close(),
    analysisWorker.close(),
  ]);
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
