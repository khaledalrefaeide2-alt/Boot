import 'server-only';
import ExcelJS from 'exceljs';
import { dayTimeKey } from '@/lib/domain/time-zone';
import { applyRtl, styleHeader } from '@/lib/reports/excel';
import type { ReportGroup, ReportSnapshot } from './types';
import { MISSING, type ReportView } from './view';

/**
 * التقرير ملفَّ Excel: الأرقام أرقاماً تُجمع وتُرتَّب، لا نصوصاً.
 *
 * والغائب يُكتب «غير متاح» لا خانةً فارغة: الفارغة يقرؤها متوسّط Excel غياباً،
 * ويقرؤها الإنسان صفراً.
 */
type Column = { header: string; key: string; width: number };
const cell = (value: number | null) => value ?? MISSING;

export async function buildReportExcel(view: ReportView, snapshot: ReportSnapshot): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = view.appName;
  workbook.created = new Date(snapshot.createdAt);

  const sheet = (name: string, columns: Column[], rows: Record<string, string | number>[]) => {
    const added = workbook.addWorksheet(name, { pageSetup: { paperSize: 9, orientation: columns.length > 6 ? 'landscape' : 'portrait', fitToPage: true, fitToHeight: 0 } });
    added.columns = columns;
    added.addRows(rows);
    applyRtl(added);
    styleHeader(added.getRow(1));
    added.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF063C30' } };
    added.eachRow((row, index) => {
      // وبلا `readingOrder` تنقلب التواريخ العربية داخل الخلية
      row.alignment = { vertical: 'middle', horizontal: 'right', readingOrder: 'rtl', wrapText: index > 1 };
      row.eachCell((item) => { if (typeof item.value === 'number' && !item.numFmt) item.numFmt = Number.isInteger(item.value) ? '#,##0' : '#,##0.0'; });
    });
    return added;
  };

  const { totals } = snapshot;
  sheet('الملخص', [{ header: 'البيان', key: 'label', width: 30 }, { header: 'القيمة', key: 'value', width: 80 }], [
    { label: 'التقرير', value: view.title },
    { label: 'الحملة', value: view.campaign.name },
    { label: 'فترة التقرير', value: view.period },
    ...view.campaign.facts.map((fact) => ({ label: fact.label, value: fact.text })),
    { label: 'حالة التقرير', value: view.stamp },
    { label: 'النسخة', value: view.revision },
    { label: 'أُنشئ', value: view.createdAt },
    { label: 'المنشورات', value: totals.posts },
    { label: 'المواد الأصلية', value: totals.originals },
    { label: 'الحسابات المشاركة', value: totals.accounts },
    { label: 'التفاعل', value: cell(totals.engagement) },
    { label: 'الإعجابات', value: cell(totals.likes) },
    { label: 'التعليقات', value: cell(totals.comments) },
    { label: 'المشاركات', value: cell(totals.shares) },
    { label: 'الحفظ', value: cell(totals.saves) },
    { label: 'المشاهدات', value: cell(totals.views) },
    { label: 'منشورات أُعلنت مشاهداتها', value: totals.viewsReported },
    { label: 'الوصول (للحملة كلّها، إدخال يدوي)', value: cell(snapshot.kpis.find((kpi) => kpi.metric === 'REACH')?.value ?? null) },
    { label: 'نسبة تحقّق الأهداف', value: view.percent?.text ?? '—' },
    ...view.narrative.filter((part) => part.lines.length > 0).map((part) => ({ label: `${part.label} (${part.origin})`, value: part.lines.join('\n') })),
    ...view.dataNotes.map((note, index) => ({ label: index === 0 ? 'قراءة الأرقام' : '', value: note })),
  ]);

  if (snapshot.kpis.length > 0) {
    sheet('الأهداف', [
      { header: 'المؤشر', key: 'label', width: 28 }, { header: 'المستهدف', key: 'target', width: 16 }, { header: 'المحقّق', key: 'value', width: 16 },
      { header: 'نسبة التحقّق %', key: 'percent', width: 16 }, { header: 'الوحدة', key: 'unit', width: 14 }, { header: 'المصدر', key: 'source', width: 44 }, { header: 'المعادلة', key: 'formula', width: 70 },
    ], snapshot.kpis.map((kpi) => ({
      label: kpi.label, target: kpi.target, value: cell(kpi.value), percent: kpi.percent === null ? '—' : Math.round(kpi.percent * 10) / 10,
      unit: kpi.unit ?? '', source: kpi.source, formula: kpi.formula,
    })));
  }

  sheet('التطور اليومي', [
    { header: 'اليوم', key: 'date', width: 14 }, { header: 'المنشورات', key: 'posts', width: 14 }, { header: 'التفاعل', key: 'engagement', width: 16 }, { header: 'المشاهدات المعلنة', key: 'views', width: 20 },
  ], snapshot.series.map((point) => ({ ...point, views: cell(point.views) })));

  const groupRows = (rows: ReportGroup[]) => rows.map((row) => ({
    name: row.name, platform: row.platformName, posts: row.posts, originals: row.originals, likes: cell(row.likes), comments: cell(row.comments),
    shares: cell(row.shares), engagement: cell(row.engagement), views: cell(row.views), viewsReported: row.viewsReported,
  }));
  const groupColumns = (name: string): Column[] => [
    { header: name, key: 'name', width: 34 }, { header: 'المنصة', key: 'platform', width: 14 }, { header: 'المنشورات', key: 'posts', width: 12 },
    { header: 'المواد الأصلية', key: 'originals', width: 14 }, { header: 'الإعجابات', key: 'likes', width: 14 }, { header: 'التعليقات', key: 'comments', width: 14 },
    { header: 'المشاركات', key: 'shares', width: 14 }, { header: 'التفاعل', key: 'engagement', width: 14 }, { header: 'المشاهدات', key: 'views', width: 16 }, { header: 'منشورات أعلنت المشاهدات', key: 'viewsReported', width: 24 },
  ];
  sheet('الحسابات', groupColumns('الحساب'), groupRows(snapshot.byAccount));
  sheet('المنصات', groupColumns('المنصة'), groupRows(snapshot.byPlatform));

  const posts = sheet('المنشورات', [
    { header: 'تاريخ النشر (دمشق)', key: 'date', width: 20 }, { header: 'الحساب', key: 'account', width: 28 }, { header: 'المنصة', key: 'platform', width: 12 },
    { header: 'النص', key: 'text', width: 70 }, { header: 'التفاعل', key: 'engagement', width: 12 }, { header: 'الإعجابات', key: 'likes', width: 12 },
    { header: 'التعليقات', key: 'comments', width: 12 }, { header: 'المشاركات', key: 'shares', width: 12 }, { header: 'المشاهدات', key: 'views', width: 14 }, { header: 'الرابط', key: 'url', width: 60 },
  ], snapshot.posts.map((post) => ({
    date: post.publishedAt ? dayTimeKey(new Date(post.publishedAt)) : 'بلا تاريخ', account: post.account, platform: post.platform, text: post.text,
    engagement: post.engagement, likes: cell(post.likes), comments: cell(post.comments), shares: cell(post.shares), views: cell(post.views), url: post.url,
  })));
  snapshot.posts.forEach((post, index) => {
    if (!post.url) return;
    const link = posts.getCell(index + 2, 10);
    link.value = { text: post.url, hyperlink: post.url };
    link.font = { color: { argb: 'FF08735B' }, underline: true };
  });

  if (snapshot.tasks.length > 0) {
    sheet('المهام', [
      { header: 'المهمة', key: 'title', width: 40 }, { header: 'الحالة', key: 'status', width: 22 }, { header: 'المكلَّف', key: 'assignee', width: 22 }, { header: 'الموعد', key: 'dueDate', width: 18 }, { header: 'النتيجة', key: 'result', width: 60 },
    ], view.tasks);
  }
  if (snapshot.materials.length > 0) {
    sheet('المواد', [
      { header: 'المادة', key: 'title', width: 40 }, { header: 'النوع', key: 'kind', width: 16 }, { header: 'الحالة', key: 'status', width: 16 }, { header: 'الموعد', key: 'dueDate', width: 18 }, { header: 'منشوراتها', key: 'posts', width: 12 },
    ], view.materials.map((item, index) => ({ ...item, posts: snapshot.materials[index]!.posts })));
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
