/**
 * فحص قراءة جواب المساعد وعرضه.
 *
 * يوجد لأن النموذج يكتب جداول وروابط وقوائم مرقّمة — وتعليماته تطلبها —
 * وكانت الشاشة تعرض الجدول أسطراً من `|`، والرابط أقواساً لا تُنقر،
 * والقائمة المرقّمة نقاطاً. وكلّ ذلك لا يُسقط شيئاً ولا يظهر في سجل.
 *
 * ويفحص الحدّ الأمني نفسه: الجواب مبنيٌّ على منشورات كتبها غرباء.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnswerContent } from '../src/components/assistant/AnswerContent';
import { parseInline, parseMarkdown, toPlainText, type Block } from '../src/lib/assistant/markdown';

const checks: { name: string; ok: boolean; detail?: string }[] = [];
function check(name: string, ok: boolean, detail?: string) {
  checks.push({ name, ok, detail });
}

const html = (source: string) =>
  renderToStaticMarkup(createElement(AnswerContent, { blocks: parseMarkdown(source) }));
const plain = (source: string) => toPlainText(parseMarkdown(source));
const only = <T extends Block['type']>(source: string, type: T) => {
  const blocks = parseMarkdown(source);
  return blocks.length === 1 && blocks[0]!.type === type
    ? (blocks[0] as Extract<Block, { type: T }>)
    : null;
};
const same = (name: string, got: unknown, want: unknown) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));

// ══════════════ الجداول ══════════════

const TABLE = '| الحساب | المنشورات | التغيّر |\n|---|:---:|---:|\n| سانا | 120 | +12% |\n| الإخبارية | 85 | -5% |';
const table = only(TABLE, 'table');
check('الجدول جدولٌ بأعمدته وصفوفه', table?.head.length === 3 && table.rows.length === 2);
check('ولا يبقى منه رمزٌ على الشاشة', !/\||---/.test(html(TABLE).replace(/<[^>]*>/g, '')));
check('جدولٌ بلا شرطات جانبية', only('أ | ب\n--- | ---\n1 | 2', 'table')?.rows.length === 1);
check(
  'والترويسة تُرسم جدولاً قبل أن يصل ما تحتها',
  ['| أ | ب |', '| أ | ب |\n', '| أ | ب |\n|', '| أ | ب |\n|--', '| أ | ب |\n|---|---|'].every(
    (part) => only(part, 'table') !== null,
  ),
);
same('الخليّة الناقصة تُملأ فراغاً', only('| أ | ب |\n|---|---|\n| 1 |', 'table')?.rows[0]?.length, 2);
check('والزائدة لا تُحذف', plain('| أ | ب |\n|---|---|\n| 1 | 2 | 3 |').includes('2 | 3'));
check('و«\\|» داخل الخليّة ليست فاصلاً', only('| أ | ب |\n|---|---|\n| س\\|ص | 2 |', 'table')?.rows[0]?.length === 2);
check('ونصٌّ فيه «|» ليس جدولاً', only('سانا | الإخبارية', 'paragraph') !== null);
same(
  'والفقرة بعد الجدول خارجه',
  parseMarkdown(`${TABLE}\n\nالخلاصة`).map((b) => b.type),
  ['table', 'paragraph'],
);

// ══════════════ القوائم ══════════════

const ordered = only('1. أول\n2. ثانٍ\n3. ثالث', 'list');
check('القائمة المرقّمة مرقّمة', ordered?.ordered === true && ordered.items.length === 3);
check('وسطرٌ فارغ بين عناصرها لا يعيد العدّ', only('1. أول\n\n2. ثانٍ', 'list')?.items.length === 2);
check('والرقم يُحفظ بعد فقرة تقطعها', html('1. أول\n\nشرح\n\n2. ثانٍ').includes('start="2"'));
same('والأرقام العربية تُقرأ', only('٤. رابع', 'list')?.start, 4);
const nested = only('1. **سانا**\n   - منشورات: 5\n   - تفاعل: 9\n2. **الإخبارية**\n   - منشورات: 3', 'list');
check(
  'والمتداخلة تبقى تحت عنصرها',
  nested?.items.length === 2 && nested.items[0]?.children[0]?.type === 'list',
);
check('و«2026. » في وسط السطر ليست قائمة', only('عام 2026. ثم', 'paragraph') !== null);
check('و**ثخين** في أول السطر ليس عنصر قائمة', only('**الخلاصة** كذا', 'paragraph') !== null);

// ══════════════ الروابط ══════════════

const link = (source: string) => parseInline(source).find((node) => node.type === 'link');
same('الرابط يُنقر', link('انظر [سانا](https://facebook.com/p/1).')?.href, 'https://facebook.com/p/1');
same(
  'وقوسان في العنوان منه',
  link('[و](https://ar.wikipedia.org/wiki/a_(b))')?.href,
  'https://ar.wikipedia.org/wiki/a_(b)',
);
same('والعنوان العاري بلا نقطة الجملة', link('في https://sana.sy/a?b=1.')?.href, 'https://sana.sy/a?b=1');
same('ولا القوس الذي يحيط به', link('(https://sana.sy/a)')?.href, 'https://sana.sy/a');
same('ولا الفاصلة العربية', link('https://sana.sy/a، ثم')?.href, 'https://sana.sy/a');
check(
  'ويُفتح في لسان جديد بلا صلة بصفحتنا',
  /target="_blank" rel="noopener noreferrer nofollow"/.test(html('[أ](https://sana.sy)')),
);

// ══════════════ الأمان ══════════════

for (const target of ['javascript:alert(1)', 'data:text/html,x', 'JaVaScRiPt:alert(1)', '//evil.co', '/admin']) {
  check(`لا رابط إلى ${target}`, !html(`[اضغط](${target})`).includes('<a'), html(`[اضغط](${target})`));
}
check(
  'النطاق الحقيقي يُكتب حين يخالفه النصّ',
  html('[facebook.com](https://evil.example/login)').includes('>evil.example<'),
);
check('ولا يُكرَّر حين يطابقه', !html('[sana.sy](https://www.sana.sy/x)').includes('('));
check('والوسم يبقى نصّاً', html('<img src=x onerror=alert(1)>').includes('&lt;img'));
check(
  'والصورة رابطٌ لا تُحمَّل',
  !html('![x](https://evil.example/?d=1)').includes('<img') && html('![x](https://evil.example/?d=1)').includes('<a'),
);

// ══════════════ الأرقام والنسخ ══════════════

for (const text of ['+12%', '-3.5', '2026-12-01', '10-20', '1/4']) {
  same(`«${text}» معزول الاتجاه وسط العربية`, parseInline(`بلغ ${text}.`)[1], { type: 'number', text });
}
for (const text of ['أ-5ب', 'COVID-19', '45,210', 'م-1']) {
  check(`و«${text}» يبقى كما هو`, parseInline(text).every((node) => node.type === 'text'));
}
same(
  'النسخ نصٌّ بلا رموز',
  plain('## الخلاصة\n\n1. **سانا**: +12%\n   - تفاعل\n2. [خبر](https://sana.sy/a)\n\n| أ | ب |\n|---|---|\n| 1 | 2 |'),
  'الخلاصة\n\n1. سانا: +12%\n   • تفاعل\n2. خبر (https://sana.sy/a)\n\nأ | ب\n1 | 2',
);

// ══════════════ لا ضياع ولا تعليق ══════════════

const LONG = `## عنوان\n\n${TABLE}\n\n1. أول [رابط](https://sana.sy/a)\n   - فرع **ثخين**\n\n> اقتباس\n\n\`\`\`\nx\n\`\`\`\n---\nتمّ`;
let broken = '';
for (let end = 0; end <= LONG.length; end += 1) {
  try {
    html(LONG.slice(0, end));
  } catch (error) {
    broken ||= `${end}: ${String(error)}`;
  }
}
check('كل مقطع من جوابٍ يتدفّق يُرسم', broken === '', broken);

for (const [name, source] of Object.entries({
  'أقواس مفتوحة': '['.repeat(20_000),
  'روابط ناقصة': '[a]('.repeat(8_000),
  نجوم: '*'.repeat(20_000),
  'ثخين ناقص': '**a '.repeat(8_000),
  'أقواس عنوان': `[a](${'(a'.repeat(8_000)}`,
  فراغات: `|${' '.repeat(20_000)}\n${' '.repeat(20_000)}x`,
  شُرَط: `|a|\n${'- '.repeat(10_000)}x`,
})) {
  const started = performance.now();
  parseMarkdown(source);
  const took = performance.now() - started;
  check(`نصٌّ خبيث لا يعلّق المتصفّح: ${name}`, took < 500, `${Math.round(took)}ms`);
}

// ══════════════ النتيجة ══════════════

const failed = checks.filter((c) => !c.ok);
for (const c of checks) console.log(`${c.ok ? '✓' : '✗'} ${c.name}${!c.ok && c.detail ? ` — ${c.detail}` : ''}`);
console.log(`\n${checks.length - failed.length}/${checks.length}`);
if (failed.length > 0) process.exit(1);
