/**
 * فحص بقاء العامل الخلفي حيّاً، وألّا يُدفع ثمن العملية مرّتين حين يعود.
 *
 * ما يُفحص هنا وقع في الإنتاج: ترحيلٌ طويل جعل compose يترك العامل بلا تشغيل،
 * فتراكمت المهام والموقع يبدو سليماً.
 *
 * كل ما يُكتب داخل معاملة تُلغى في آخرها، ويُقرأ `VERIFY_DATABASE_URL`
 * وحده لا `DATABASE_URL`.
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type ExtractionStatus } from '../src/generated/prisma';
import { staleRunWhere } from '../src/worker/scheduler';

const url = process.env.VERIFY_DATABASE_URL;
if (!url) {
  console.error('\n✗ هذا الفحص يحتاج قاعدة اختبار: VERIFY_DATABASE_URL="postgresql://…/db_test"\n');
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
const checks: { name: string; ok: boolean; detail?: string }[] = [];
const check = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

class Rollback extends Error {}
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

/** نصّ خدمة واحدة من ملف compose، بلا تعليقات */
function service(compose: string, name: string): string {
  const lines = compose.split('\n').filter((line) => !/^\s*#/.test(line));
  const start = lines.indexOf(`  ${name}:`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^ {0,2}\S/.test(line));
  return start < 0 ? '' : rest.slice(0, end < 0 ? undefined : end).join('\n');
}

function checkDeployment(): void {
  for (const file of ['docker-compose.prod.yml', 'docker-compose.yml']) {
    const worker = service(read(file), 'worker');
    check(`${file}: خدمة العامل موجودة`, worker.includes("command: ['worker']"));
    check(
      `${file}: تشغيل العامل لا يتوقّف على سلامة التطبيق`,
      !/app:\s*\n\s*condition: service_healthy/.test(worker),
      'ترحيلٌ أطول من مهلة الفحص يتركه «Created» إلى الأبد',
    );
    check(`${file}: يعود العامل من تلقائه إن سقط`, /restart: unless-stopped/.test(worker));
  }
  check(
    'وللعامل فحص صحّة في الإنتاج يقرأ نبضته',
    /healthcheck:[\s\S]*worker-alive/.test(service(read('docker-compose.prod.yml'), 'worker')) &&
      /worker-alive/.test(read('src/worker/index.ts')),
  );

  const entry = read('docker-entrypoint.sh');
  const branch = entry.slice(entry.indexOf('  worker)'), entry.indexOf('  *)'));
  check(
    'والعامل ينتظر الترحيلات قبل أن يبدأ',
    branch.indexOf('worker:wait') > 0 &&
      branch.indexOf('worker:wait') < branch.indexOf('worker:prod'),
  );

  for (const file of [
    'src/app/(admin)/admin/extractions/extractions-client.tsx',
    'src/app/(admin)/admin/page.tsx',
    'src/app/api/extractions/route.ts',
    'src/app/api/extractions/bulk/route.ts',
    'src/app/api/extractions/backfill/route.ts',
  ]) {
    check(`${file}: لا يرشد مدير الخادم إلى أمر المطوّر`, !/npm run worker/.test(read(file)));
  }
}

async function checkStaleRuns(): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      const platform = await tx.platform.create({ data: { code: 'vw', name: 'vw' } });
      const account = await tx.account.create({
        data: { platformId: platform.id, name: 'vw', url: 'https://example.invalid/vw' },
      });
      const run = (id: string, status: ExtractionStatus, createdAt: Date, startedAt?: Date) =>
        tx.extractionRun.create({
          data: {
            id,
            status,
            createdAt,
            startedAt,
            accountId: account.id,
            platformId: platform.id,
            actorId: 'vw',
            trigger: 'MANUAL',
          },
        });

      await run('vw-queued', 'PENDING', ago(600));
      await run('vw-lost', 'PENDING', ago(600));
      await run('vw-new', 'PENDING', ago(1));
      await run('vw-late-start', 'RUNNING', ago(600), ago(2));
      await run('vw-hung', 'RUNNING', ago(600), ago(90));
      await run('vw-done', 'SUCCEEDED', ago(600), ago(590));

      const stale = async (queued: string[] | null) =>
        (
          await tx.extractionRun.findMany({
            where: { AND: [staleRunWhere(ago(30), queued), { accountId: account.id }] },
            select: { id: true },
            orderBy: { id: 'asc' },
          })
        )
          .map((row) => row.id.slice(3))
          .join('،');

      const known = await stale(['vw-queued']);
      check('عمليةٌ تنتظر دورها في الطابور لا تُعلَن فاشلة مهما طال الانتظار', !known.includes('queued'), known);
      check('وما بدأ للتوّ بعد انتظارٍ طويل ليس عالقاً', !known.includes('late-start'), known);
      check('والعالق حقّاً يُحرَّر: مفقودٌ من الطابور، وجارٍ تجاوز مهلته', known === 'hung،lost', known);
      const unknown = await stale(null);
      check('وطابورٌ لا يُسأل الآن لا يُحكم على من فيه', unknown === 'hung', unknown);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

async function main() {
  checkDeployment();
  await checkStaleRuns();

  const failed = checks.filter((entry) => !entry.ok);
  for (const { name, ok, detail } of checks) {
    console.log(`${ok ? '✓' : '✗'} ${name}${!ok && detail ? ` — ${detail}` : ''}`);
  }
  console.log(`\n${checks.length - failed.length}/${checks.length}`);
  await prisma.$disconnect();
  process.exit(failed.length > 0 ? 1 : 0);
}

void main();
