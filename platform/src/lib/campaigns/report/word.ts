import 'server-only';
import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, Header, HeadingLevel, ImageRun, LineRuleType, Packer, PageBreak, PageNumber,
  Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, VerticalAlignTable, WidthType, type IRunOptions, type ParagraphChild,
} from 'docx';
import { defaultCover, renderReportChart, type ReportChart } from './render';
import type { ReportSnapshot } from './types';
import type { ReportView } from './view';

/** التقرير ملفَّ Word قابلاً للتحرير: نصٌّ وجداول حقيقية، والرسوم صوراً */
const BRAND = '063C30';
const GOLD = 'AC762A';
const SOFT = 'EFF3EE';
const MUTED = '50645D';
const RULE = 'D5DFD7';
/** خطٌّ يحمله كلّ جهاز وفيه عربية تامّة */
const FONT = 'Arial';
const WIDTH = 9_640;
/** عرض الصورة بالبكسل داخل هوامش A4 */
const IMAGE_WIDTH = 640;

const run = (text: string, options: IRunOptions = {}) =>
  new TextRun({ text, rightToLeft: /[\u0621-\u064A]/.test(text), font: FONT, size: 21, ...options });

/** في الفقرة العربية `START` هو اليمين */
const paragraph = (children: ParagraphChild[], options: ConstructorParameters<typeof Paragraph>[0] & object = {}) =>
  new Paragraph({
    bidirectional: true, alignment: AlignmentType.START, ...options,
    // بلا `AUTO` يُقرأ التباعد ارتفاعاً ثابتاً فتُقصّ الصور
    spacing: { after: 110, line: 320, ...options.spacing, lineRule: LineRuleType.AUTO }, children,
  });

const text = (value: string, options?: IRunOptions) => paragraph([run(value, options)]);
const note = (value: string) => text(value, { size: 17, color: MUTED });
const bullet = (value: string) => paragraph([run(value)], { bullet: { level: 0 } });
const heading = (value: string) => paragraph([run(value, { bold: true, size: 30, color: BRAND })], {
  heading: HeadingLevel.HEADING_1, keepNext: true, spacing: { before: 320, after: 130 },
  border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: GOLD, space: 3 } },
});

function table(widths: number[], titles: string[], rows: string[][]): Table {
  const total = widths.reduce((sum, width) => sum + width, 0);
  const columnWidths = widths.map((width) => Math.round((width / total) * WIDTH));
  const border = { style: BorderStyle.SINGLE, size: 4, color: RULE };
  const none = { style: BorderStyle.NONE, size: 0, color: 'auto' };
  const cell = (value: string, column: number, header: boolean, shaded: boolean) => new TableCell({
    width: { size: columnWidths[column]!, type: WidthType.DXA },
    verticalAlign: VerticalAlignTable.CENTER,
    margins: { top: 70, bottom: 70, left: 90, right: 90 },
    ...(header || shaded ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: header ? BRAND : SOFT } } : {}),
    children: [paragraph([run(value, { size: 18, bold: header, ...(header ? { color: 'FFFFFF' } : {}) })], {
      alignment: column === 0 ? AlignmentType.START : AlignmentType.CENTER, spacing: { after: 0 },
    })],
  });
  return new Table({
    visuallyRightToLeft: true, columnWidths, width: { size: WIDTH, type: WidthType.DXA },
    borders: { top: none, left: none, right: none, insideVertical: none, bottom: border, insideHorizontal: border },
    rows: [
      new TableRow({ tableHeader: true, cantSplit: true, children: titles.map((title, column) => cell(title, column, true, false)) }),
      ...rows.map((row, index) => new TableRow({ cantSplit: true, children: row.map((value, column) => cell(value, column, false, index % 2 === 1)) })),
    ],
  });
}

const image = (data: Buffer, width: number, height: number, label: string, type: 'png' | 'jpg') =>
  new ImageRun({ type, data, transformation: { width: Math.round(width), height: Math.round(height) }, altText: { name: label, title: label, description: label } });

export async function buildReportWord(view: ReportView, snapshot: ReportSnapshot): Promise<Buffer> {
  const chart = async (name: ReportChart, label: string) => {
    const { data, width, height } = await renderReportChart(view, name);
    return paragraph([image(data, IMAGE_WIDTH, (IMAGE_WIDTH * height) / width, label, 'png')], { alignment: AlignmentType.CENTER });
  };
  const story = (key: string) => {
    const part = view.narrative.find((item) => item.key === key)!;
    return part.lines.length === 0 ? [] : [heading(part.label), ...part.lines.map((line) => text(line)), note(part.origin)];
  };
  const hasActivity = view.split.some((part) => part.amount > 0);
  const groups = (name: string, rows: ReportView['platforms']) =>
    table([2.6, 1.1, 1, 1.2, 1.2, 1.2], [name, 'المنصة', 'المنشورات', 'المشاهدات', 'التفاعل', 'متوسط المنشور'],
      rows.map((row) => [row.name, row.platform, row.posts, row.views, row.engagement, row.average]));

  const body: (Paragraph | Table)[] = [
    text(view.owner, { bold: true, color: MUTED }),
    paragraph([snapshot.campaign.cover
      ? image(Buffer.from(snapshot.campaign.cover, 'base64'), IMAGE_WIDTH, (IMAGE_WIDTH * 560) / 1200, 'غلاف الحملة', 'jpg')
      : image(await defaultCover(), IMAGE_WIDTH, (IMAGE_WIDTH * 724) / 1206, 'الجامع الأموي في دمشق', 'jpg')]),
    paragraph([run(view.typeLabel, { bold: true, size: 26, color: GOLD })], { spacing: { before: 500, after: 60 } }),
    paragraph([run(view.campaign.name, { bold: true, size: 52, color: BRAND })], { spacing: { after: 80, line: 276 } }),
    ...(view.title === `${view.typeLabel} — ${view.campaign.name}` ? [] : [text(view.title, { size: 25, color: MUTED })]),
    paragraph([run(view.period, { size: 26 })], { spacing: { after: 300 } }),
    ...view.campaign.facts.map((fact) => paragraph([run(`${fact.label}: `, { color: MUTED }), run(fact.text, { bold: true })])),
    paragraph([run(view.stamp, { bold: true, color: view.draft ? 'C0262D' : '147339' })], { spacing: { before: 300 } }),
    note(`النسخة ${view.revision} · أُنشئ ${view.createdAt}`),
    new Paragraph({ children: [new PageBreak()] }),

    ...story('summary'),
    ...(view.campaign.description.length + view.campaign.objectives.length > 0
      ? [heading('الحملة وأهدافها'), ...view.campaign.description.map((line) => text(line)), ...view.campaign.objectives.map(bullet)]
      : []),

    heading('الأرقام العامة'),
    table([1.4, 1.2, 1.2, 2.6], ['المؤشر', 'القيمة', 'التغيّر', 'إيضاح'],
      view.cards.map((card) => [card.label, card.value, card.change?.text ?? '—', card.hint])),
    ...(view.previousPeriod ? [note(`التغيّر مقارنةً بالفترة السابقة: ${view.previousPeriod}`)] : []),
    ...(hasActivity ? [paragraph([], { spacing: { after: 60 } }), await chart('split', 'توزيع التفاعل')] : []),

    ...(view.kpis.length > 0
      ? [
          heading('تحقّق الأهداف'),
          ...(view.percent ? [text(`نسبة التحقّق الإجمالية: ${view.percent.text}`, { bold: true, size: 24, color: BRAND })] : []),
          table([1.8, 1.4, 1.1, 1.1, 2.4], ['المؤشر', 'المستهدف', 'المحقّق', 'النسبة', 'المصدر'],
            view.kpis.map((kpi) => [kpi.label, kpi.target, kpi.value, kpi.percent, kpi.source])),
        ]
      : []),

    ...(view.buckets.length > 0
      ? [
          heading('التطور الزمني'),
          text(`التفاعل ${view.seriesUnit}`, { bold: true }), await chart('engagement', 'التفاعل عبر الزمن'),
          text(`المنشورات ${view.seriesUnit}`, { bold: true }), await chart('posts', 'المنشورات عبر الزمن'),
          note('التفاعل محسوب على يوم نشر المنشور، لا على يوم وقوع التفاعل.'),
        ]
      : []),
    ...(view.platforms.length > 0
      ? [
          heading('أداء المنصات'), await chart('platforms', 'التفاعل بحسب المنصة'), groups('المنصة', view.platforms),
          heading('أداء الحسابات'), groups('الحساب', view.accounts),
          ...(view.moreAccounts > 0 ? [note(`وعدد الحسابات الأخرى ${view.moreAccounts}، وهي في ملف Excel.`)] : []),
        ]
      : []),

    ...(view.topPosts.length > 0 ? [heading('أبرز المنشورات')] : []),
    ...view.topPosts.flatMap((post, index) => {
      const thumbnail = snapshot.topPosts[index]?.image;
      return [
        paragraph([run(`${index + 1}. ${post.account}`, { bold: true }), run(` · ${post.platform} · ${post.publishedAt}`, { size: 18, color: MUTED })],
          { keepNext: true, spacing: { before: 200, after: 60 } }),
        ...(thumbnail ? [paragraph([image(Buffer.from(thumbnail, 'base64'), 208, 144, 'صورة المنشور', 'jpg')], { keepNext: true })] : []),
        paragraph([run(post.text)], { keepNext: true }),
        paragraph([run(post.metrics.map((metric) => `${metric.label}: ${metric.value}`).join(' · '), { size: 18, color: MUTED })], { keepNext: post.url !== '' }),
        ...(post.url
          ? [paragraph([new ExternalHyperlink({ link: post.url, children: [run('فتح المنشور الأصلي', { size: 18, color: '08735B', underline: {} })] })])]
          : []),
      ];
    }),

    ...(view.tasks.length > 0
      ? [heading('نتائج المهام'), table([2, 1.3, 1.2, 1.3, 2], ['المهمة', 'الحالة', 'المكلَّف', 'الموعد', 'النتيجة'],
          view.tasks.map((task) => [task.title, task.status, task.assignee, task.dueDate, task.result]))]
      : []),
    ...(view.materials.length > 0
      ? [heading('المواد'), table([2.2, 1, 1, 1.3, 1], ['المادة', 'النوع', 'الحالة', 'الموعد', 'منشوراتها'],
          view.materials.map((item) => [item.title, item.kind, item.status, item.dueDate, item.posts]))]
      : []),
    ...story('notes'),
    ...story('recommendations'),
    heading('قراءة الأرقام'),
    ...view.dataNotes.map(bullet),
    bullet(`آخر تحديث لبيانات المنشورات: ${view.dataUpdatedAt}`),
  ];

  const page = (...children: IRunOptions['children'] & object) => new TextRun({ children, font: FONT, size: 16, color: MUTED });
  return Packer.toBuffer(new Document({
    creator: view.appName, title: view.title,
    sections: [{
      properties: { titlePage: true, page: { size: { width: 11_906, height: 16_838 }, margin: { top: 1_134, bottom: 1_134, left: 1_133, right: 1_133 } } },
      headers: { default: new Header({ children: [note(`${view.campaign.name} · ${view.period}`)] }) },
      footers: {
        default: new Footer({
          children: [paragraph([run(`${view.stamp} · صفحة `, { size: 16, color: MUTED }), page(PageNumber.CURRENT), run(' من ', { size: 16, color: MUTED }), page(PageNumber.TOTAL_PAGES)])],
        }),
      },
      children: body,
    }],
  }));
}
