/**
 * فحص الجدولة التلقائية — على قاعدة حقيقية.
 *
 * ما يُفحص هنا يُدفع ثمنه: حساب متعثر يُشغَّل كل دقيقة، أو حساب مستحق لا
 * يصل دوره. وكلاهما يحدث في الاستعلام لا في نصّ الشيفرة.
 *
 * كل ما يُكتب داخل معاملة تُلغى في آخرها، ويُقرأ `VERIFY_DATABASE_URL`
 * وحده لا `DATABASE_URL`.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type ExtractionStatus, type ExtractionTrigger } from '../src/generated/prisma';
import { findDueAccounts } from '../src/worker/scheduler';
import { bulkScheduleSchema } from '../src/lib/validation/sources';
import { AUTO_INTERVALS, extractionIntervalLabel } from '../src/lib/domain/constants';

const url = process.env.VERIFY_DATABASE_URL;
if (!url) {
  console.error('\n✗ هذا الفحص يحتاج قاعدة اختبار: VERIFY_DATABASE_URL="postgresql://…/db_test"\n');
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
const checks: { name: string; ok: boolean; detail?: string }[] = [];
const check = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });

class Rollback extends Error {}
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

async function main() {
  try {
    await prisma.$transaction(
      async (tx) => {
        await tx.account.updateMany({ data: { extractionIntervalMinutes: 0 } });
        const platform = await tx.platform.create({ data: { code: 'vs', name: 'vs' } });
        const off = await tx.platform.create({
          data: { code: 'vs-off', name: 'vs-off', status: 'INACTIVE' },
        });

        const account = async (
          name: string,
          options: {
            every?: number;
            last?: Date | null;
            isActive?: boolean;
            platformId?: string;
            run?: { at: Date; status: ExtractionStatus; trigger?: ExtractionTrigger };
          } = {},
        ) => {
          const platformId = options.platformId ?? platform.id;
          const row = await tx.account.create({
            data: {
              name,
              url: `https://vs.test/${name}`,
              platformId,
              isActive: options.isActive ?? true,
              extractionIntervalMinutes: options.every ?? 360,
              lastExtractedAt: options.last ?? null,
            },
          });
          if (options.run) {
            await tx.extractionRun.create({
              data: {
                accountId: row.id,
                platformId,
                actorId: 'a~b',
                status: options.run.status,
                trigger: options.run.trigger ?? 'SCHEDULED',
                createdAt: options.run.at,
              },
            });
          }
        };

        await account('manual', { every: 0, last: ago(99_999) });
        await account('never');
        await account('overdue', { last: ago(1000) });
        await account('oldest', { last: ago(9000) });
        await account('fresh', { last: ago(10) });
        await account('disabled', { last: ago(1000), isActive: false });
        await account('platform-off', { last: ago(1000), platformId: off.id });
        await account('failed-now', { last: ago(1000), run: { at: ago(5), status: 'FAILED' } });
        await account('empty-now', { run: { at: ago(5), status: 'NO_RESULTS' } });
        await account('cancelled-now', { run: { at: ago(5), status: 'CANCELLED' } });
        await account('failed-before', { last: ago(1000), run: { at: ago(400), status: 'FAILED' } });
        await account('open', { last: ago(1000), run: { at: ago(700), status: 'RUNNING' } });
        await account('manual-failed', {
          last: ago(1000),
          run: { at: ago(5), status: 'FAILED', trigger: 'MANUAL' },
        });

        const order = (await findDueAccounts(tx, 100)).map((row) => row.name);
        const due = new Set(order);

        check('اليدوي لا يُجدول أبداً', !due.has('manual'));
        check('تلقائي لم يُسحب قط: مستحق الآن', due.has('never'));
        check('مضت مدته: مستحق', due.has('overdue'));
        check('لم تمضِ مدته: ينتظر', !due.has('fresh'));
        check('الحساب المعطّل لا يُجدول', !due.has('disabled'));
        check('منصة متوقفة: لا يُجدول', !due.has('platform-off'));
        check('عملية قائمة: لا تُضاف ثانية', !due.has('open'));
        check('فشل قبل دقائق: ينتظر مدته ولا يُعاد كل دقيقة', !due.has('failed-now'));
        check('بلا نتائج قبل دقائق: ينتظر مدته', !due.has('empty-now'));
        check('أُلغي قبل دقائق: لا يعود فوراً', !due.has('cancelled-now'));
        check('فشل ومضت المدة: يُعاد', due.has('failed-before'));
        check('فشل تشغيل يدوي لا يؤخّر التلقائي', due.has('manual-failed'));
        check(
          'الأقدم استحقاقاً أولاً',
          order.indexOf('never') === 0 && order.indexOf('oldest') < order.indexOf('overdue'),
          order.join(' ← '),
        );

        for (let index = 0; index < 60; index += 1) {
          await account(`busy-${index}`, { last: ago(1) });
        }
        const crowded = await findDueAccounts(tx, 100);
        check('ستون حساباً غير مستحق لا تحجب المستحق', crowded.length === order.length);
        check('الحدّ يُحترم', (await findDueAccounts(tx, 2)).length === 2);

        throw new Rollback();
      },
      { timeout: 60_000 },
    );
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }

  const accepts = (value: unknown) =>
    bulkScheduleSchema.safeParse({ accountIds: ['a'], extractionIntervalMinutes: value }).success;
  check('الجماعي يقبل «يدوي» وكل المدد المعروضة', accepts(0) && AUTO_INTERVALS.every((item) => accepts(item.value)));
  check('ويرفض ما عداها', ![1, 5, -30, 45, 1.5, '60', null, undefined].some(accepts));
  check(
    'المدة تُقرأ كلمةً لا دقائق',
    extractionIntervalLabel(360) === 'كل 6 ساعات' &&
      extractionIntervalLabel(0) === 'يدوي فقط' &&
      extractionIntervalLabel(45) === 'كل 45 دقيقة',
  );

  const failed = checks.filter((item) => !item.ok);
  for (const item of checks) {
    console.log(`${item.ok ? '✓' : '✗'} ${item.name}${!item.ok && item.detail ? ` — ${item.detail}` : ''}`);
  }
  console.log(`\n${checks.length - failed.length}/${checks.length}`);
  await prisma.$disconnect();
  process.exit(failed.length > 0 ? 1 : 0);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
