import 'dotenv/config';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { prisma } from '@/lib/db';

/*
 * انتظار أن يُتمّ التطبيق ترحيلات القاعدة — قبل أن يبدأ العامل.
 *
 * ★ كان الانتظار في compose (`depends_on: app: service_healthy`)، وهو ما أوقف
 *   العامل نهائياً.
 *
 *   ترحيلٌ أطول من مهلة فحص الصحّة يجعل compose يحكم على التطبيق بالفشل ويترك
 *   حاوية العامل «Created»: لم تبدأ قطّ، فلا تشملها `restart`. ثم يُتمّ التطبيق
 *   ترحيله ويعود سليماً، ويبقى الموقع يعمل بلا عامل والمهام تتراكم.
 *
 *   وهنا لا مهلة تنتهي: يُعاد السؤال حتى يصير الجواب نعم.
 *
 * والمقارنة بالترحيلات التي في هذه الصورة وحدها: قاعدةٌ أحدث منها — بعد رجوعٍ
 * إلى نسخة سابقة — لا توقفه.
 */

const RETRY_MS = 3_000;

async function pendingMigrations(): Promise<string[]> {
  const local = readdirSync(join(process.cwd(), 'prisma/migrations'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  // أوّل نشر: الجدول نفسه لم يُنشأ بعد، والسؤال عنه خطأٌ يملأ السجل كل ثلاث ثوانٍ
  const [table] = await prisma.$queryRaw<{ ready: boolean }[]>`
    SELECT to_regclass('_prisma_migrations') IS NOT NULL AS ready
  `;
  if (!table?.ready) return local;
  const rows = await prisma.$queryRaw<{ migration_name: string }[]>`
    SELECT migration_name FROM _prisma_migrations
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
  `;
  const applied = new Set(rows.map((row) => row.migration_name));
  return local.filter((name) => !applied.has(name));
}

async function main() {
  let last = '';
  for (;;) {
    const state = await pendingMigrations().then(
      (pending) => (pending.length ? `بانتظار ${pending.length} ترحيل: ${pending[0]}` : ''),
      () => 'بانتظار قاعدة البيانات',
    );
    if (!state) break;
    if (state !== last) console.log(`⏳ ${state}`);
    last = state;
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
  await prisma.$disconnect();
}

void main();
