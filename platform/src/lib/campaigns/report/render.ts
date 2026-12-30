import 'server-only';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NodeCompiler } from '@myriaddreamin/typst-ts-node-compiler';
import sharp from 'sharp';
import type { ReportSnapshot } from './types';
import type { ReportView } from './view';

/**
 * رسم التقرير ملفَّ PDF أو معاينةً أو رسماً مفرداً لملف Word.
 *
 * بلا متصفّح على الخادم: محرّكٌ واحد يحسن تشكيل العربية واتجاهها، والمعاينة
 * والملف منه نفسه فلا تعد الشاشةُ بما لا يخرج في الورقة.
 *
 * ★ والبيانات تدخل ملفَّ JSON لا نصَّ قالب، فما في المنشورات يُكتب ولا يُنفَّذ.
 */
const HERE = path.join(process.cwd(), 'src/lib/campaigns/report');
const FONTS = ['IBMPlexSansArabic_400Regular', 'IBMPlexSansArabic_600SemiBold', 'IBMPlexSansArabic_700Bold', 'NotoEmoji_400Regular'];
/** مجلدٌ فارغ: القالب لا يصل إلى ملفٍّ سوى ما يُوضع فيه هنا */
const WORKSPACE = path.join(tmpdir(), 'campaign-report');

type Engine = { compiler: NodeCompiler; template: string; art: Buffer };
let engine: Promise<Engine> | null = null;

async function load(): Promise<Engine> {
  const [template, art, ...fontBlobs] = await Promise.all([
    readFile(path.join(HERE, 'template.typ'), 'utf8'),
    sharp(path.join(process.cwd(), 'public/art/damascus.webp')).extract({ left: 0, top: 0, width: 1206, height: 724 }).jpeg({ quality: 78 }).toBuffer(),
    ...FONTS.map((name) => readFile(path.join(HERE, 'fonts', `${name}.ttf`))),
  ]);
  mkdirSync(WORKSPACE, { recursive: true });
  return { compiler: NodeCompiler.create({ fontArgs: [{ fontBlobs }], workspace: WORKSPACE }), template, art };
}

/** غلاف الحملة التي لم تُرفع لها صورة — في PDF وWord معاً */
export async function defaultCover(): Promise<Buffer> {
  engine ??= load();
  return (await engine.catch((error: unknown) => { engine = null; throw error; })).art;
}

export type ReportChart = 'engagement' | 'posts' | 'platforms' | 'split';

async function compile<T>(
  view: ReportView, snapshot: ReportSnapshot | null, only: ReportChart | null,
  output: (compiler: NodeCompiler, source: { mainFileContent: string }) => T,
): Promise<T> {
  engine ??= load();
  const { compiler, template, art } = await engine.catch((error: unknown) => { engine = null; throw error; });
  // من هنا إلى الختام متزامن: فلا يدخل تقريرٌ على ملفات غيره
  const put = (name: string, data: Buffer) => compiler.mapShadow(path.join(WORKSPACE, name), data);
  try {
    put('data.json', Buffer.from(JSON.stringify({ ...view, only })));
    if (snapshot) {
      put('art.jpg', art);
      if (snapshot.campaign.cover) put('cover.jpg', Buffer.from(snapshot.campaign.cover, 'base64'));
      snapshot.topPosts.forEach((post, index) => { if (post.image) put(`post-${index}.jpg`, Buffer.from(post.image, 'base64')); });
    }
    return output(compiler, { mainFileContent: template });
  } finally {
    compiler.resetShadow();
    compiler.evictCache(10);
  }
}

export const renderReportPdf = (view: ReportView, snapshot: ReportSnapshot): Promise<Buffer> =>
  compile(view, snapshot, null, (compiler, source) => compiler.pdf(source));

export const renderReportSvg = (view: ReportView, snapshot: ReportSnapshot): Promise<string> =>
  compile(view, snapshot, null, (compiler, source) => compiler.plainSvg(source));

/** رسمٌ مفرد صورةً — حروفه مسارات فلا يحتاج خطّاً على الخادم ولا على جهاز القارئ */
export async function renderReportChart(view: ReportView, chart: ReportChart): Promise<{ data: Buffer; width: number; height: number }> {
  const svg = await compile(view, null, chart, (compiler, source) => compiler.plainSvg(source));
  const { data, info } = await sharp(Buffer.from(svg), { density: 200 }).flatten({ background: '#ffffff' }).png().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}
