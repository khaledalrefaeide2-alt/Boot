import 'server-only';
import ExcelJS from 'exceljs';
import { cellText } from '@/lib/accounts/import';
import { inspectZip } from '@/lib/accounts/zip-guard';
import { MAX_LINKS_PER_BATCH, parsePostLink } from '@/lib/domain/post-link';
import { normalizeForSearch } from '@/lib/analysis/text';
import { applyRtl, styleHeader } from '@/lib/reports/excel';
import type { LinkInput } from './urls';

export class LinksFileError extends Error {}

const LINK_HEADERS = new Set(['الرابط', 'رابط', 'رابط المنشور', 'روابط', 'الروابط', 'url', 'link', 'post url', 'links'].map(normalizeForSearch));

/** الرابط وراء النصّ يتقدّم على النصّ: الخلية قد تكتب «اضغط هنا» */
function linkText(cell: ExcelJS.Cell): string {
  const hyperlink = (cell.value as { hyperlink?: unknown } | null)?.hyperlink;
  return typeof hyperlink === 'string' ? hyperlink.trim() : cellText(cell);
}

/**
 * روابط المنشورات من ملف Excel.
 *
 * عمود «الرابط» إن سُمّي، وإلا العمود الذي فيه أكثر الروابط: الملفّ يصل من
 * جهةٍ أخرى غالباً، ومن أرسله لم يرَ قالبنا.
 */
export async function parseLinksWorkbook(buffer: ArrayBuffer): Promise<LinkInput[]> {
  const verdict = inspectZip(buffer);
  if (!verdict.ok) throw new LinksFileError(`تعذّرت قراءة الملف — ${verdict.reason}. تأكد أنه بصيغة Excel ‏(.xlsx)`);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new LinksFileError('تعذّرت قراءة الملف — تأكد أنه بصيغة Excel ‏(.xlsx) وغير تالف');
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new LinksFileError('الملف لا يحتوي على أي ورقة');

  let column = 0;
  const counts = new Map<number, number>();
  sheet.eachRow((row, line) => {
    row.eachCell((cell, index) => {
      if (line === 1 && !column && LINK_HEADERS.has(normalizeForSearch(cellText(cell)))) column = index;
      if (parsePostLink(linkText(cell))?.platform) counts.set(index, (counts.get(index) ?? 0) + 1);
    });
  });
  const named = column > 0;
  if (!named) column = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  if (!column) throw new LinksFileError('لم يُعثر على عمود روابط. سمِّ العمود «الرابط» أو نزّل القالب');

  const inputs: LinkInput[] = [];
  sheet.eachRow((row, line) => {
    const value = linkText(row.getCell(column));
    if (line === 1 && !parsePostLink(value)?.platform) return; // العنوان
    if (!value && !row.hasValues) return;
    inputs.push({ line, value: value || '(خلية الرابط فارغة)' });
  });
  if (inputs.length === 0) throw new LinksFileError('لا روابط في الملف');
  if (inputs.length > MAX_LINKS_PER_BATCH) {
    throw new LinksFileError(`في الملف ${inputs.length} صفاً، والحدّ ${MAX_LINKS_PER_BATCH} في المرّة. قسّمه إلى ملفات`);
  }
  return inputs;
}

export async function buildLinksTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('الروابط');
  sheet.columns = [{ header: 'الرابط', key: 'url', width: 80 }];
  // الأمثلة في ورقةٍ ثانية: الأولى وحدها تُقرأ، فلا يُطلب استخراج مثال
  const examples = workbook.addWorksheet('أمثلة');
  examples.columns = [{ header: 'المنصة', key: 'platform', width: 16 }, { header: 'شكل الرابط', key: 'url', width: 70 }];
  examples.addRows([
    { platform: 'فيسبوك', url: 'https://www.facebook.com/PageName/posts/123456789012345' },
    { platform: 'إكس', url: 'https://x.com/AccountName/status/1234567890123456789' },
    { platform: 'إنستغرام', url: 'https://www.instagram.com/p/AbCdEfGhIjK/' },
  ]);
  for (const each of [sheet, examples]) {
    applyRtl(each);
    styleHeader(each.getRow(1));
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
