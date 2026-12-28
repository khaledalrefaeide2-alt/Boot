/**
 * قراءة جواب المساعد: من نصّ Markdown إلى كتلٍ تُرسم.
 *
 * دالّةٌ خالصة بلا React: يرسمها `AnswerContent`، ويأخذ منها زرّ النسخ نصّه،
 * ويفحصها `verify:markdown` بلا متصفّح.
 *
 * ★ ولا مكتبة هنا، ولا HTML يمرّ في أيّ موضع.
 *
 *   الجواب مبنيٌّ جزئياً على منشورات كتبها أشخاص خارج المنصة. فالوسوم تبقى
 *   نصّاً يُقرأ، والصورة المضمَّنة تصير رابطاً ولا تُحمَّل: صورةٌ يطلبها
 *   المتصفّح وحده تحمل في عنوانها ما شاء كاتبها إلى خادمه.
 */
import { safeExternalUrl } from '@/lib/utils';

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  /**
   * عددٌ بإشارة أو تاريخٌ أو مدى — يُعزل اتجاهه وسط العربية.
   *
   * وإلا انقلب ترتيبه على الشاشة: «+12%» تصير «12%+»، و«10-20» تصير «20-10».
   */
  | { type: 'number'; text: string }
  | { type: 'strong' | 'em'; children: Inline[] }
  /** `host` النطاق الحقيقي، ويُعرض حين لا يقوله نصّ الرابط */
  | { type: 'link'; href: string; host: string; bare: boolean; children: Inline[] };

export interface ListItem {
  content: Inline[];
  children: Block[];
}

export type Block =
  | { type: 'heading' | 'paragraph'; content: Inline[] }
  | { type: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { type: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'code'; text: string }
  | { type: 'rule' };

// ══════════════════ داخل السطر ══════════════════

/** عنوانٌ قد يحوي قوسين متوازنين — كروابط ويكيبيديا */
const URL_IN_PARENS = String.raw`((?:[^\s()<>]|\([^\s()<>]*\))+)`;

const INLINE = new RegExp(
  [
    '`([^`]+)`',
    String.raw`!?\[([^\[\]]*(?:\[[^\[\]]*\][^\[\]]*)*)\]\(\s*<?${URL_IN_PARENS}>?(?:\s+"[^"]*")?\s*\)`,
    String.raw`\*\*(?=\S)(.+?)\*\*`,
    String.raw`(?<![\w*])\*(?=[^\s*])([^*]*[^\s*])\*(?![\w*])`,
    String.raw`(https?:\/\/[^\s<>"'\x60|\[\]،؛؟]+)`,
    String.raw`(?<![^\s(:،])([+\-−]\d+(?:[.,٫٬]\d+)*%?|\d+(?:[-–/:]\d+)+%?)(?![\w\-−])`,
  ].join('|'),
  'g',
);

function hostOf(href: string): string {
  return new URL(href).hostname.replace(/^www\./, '');
}

/** ما يلتصق بآخر الرابط من ترقيم الجملة ليس منه */
function trimUrl(raw: string): string {
  let url = raw.replace(/[.,;:!?*_]+$/, '');
  while (url.endsWith(')') && url.split(')').length > url.split('(').length) {
    url = url.slice(0, -1).replace(/[.,;:!?*_]+$/, '');
  }
  return url;
}

export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  const pushText = (text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last?.type === 'text') last.text += text;
    else out.push({ type: 'text', text });
  };

  let cursor = 0;
  for (const match of source.matchAll(INLINE)) {
    const [whole, code, label, target, strong, em, bare, number] = match;
    pushText(source.slice(cursor, match.index));
    cursor = match.index + whole.length;

    if (code !== undefined) {
      out.push({ type: 'code', text: code });
    } else if (target !== undefined) {
      const href = safeExternalUrl(target);
      // رابطٌ بغير http(s) يبقى نصُّه وحده: لا يُنقر ما قد يكون شيفرة
      if (href) {
        const children = parseInline(label ?? '').flatMap(unlink);
        out.push({
          type: 'link',
          href,
          host: hostOf(href),
          bare: false,
          children: children.length > 0 ? children : [{ type: 'text', text: hostOf(href) }],
        });
      } else {
        pushText(label ?? '');
      }
    } else if (strong !== undefined) {
      out.push({ type: 'strong', children: parseInline(strong) });
    } else if (em !== undefined) {
      out.push({ type: 'em', children: parseInline(em) });
    } else if (bare !== undefined) {
      const url = trimUrl(bare);
      const href = safeExternalUrl(url);
      if (href) {
        out.push({
          type: 'link',
          href,
          host: hostOf(href),
          bare: true,
          children: [{ type: 'text', text: shortUrl(href) }],
        });
        pushText(bare.slice(url.length));
      } else {
        pushText(bare);
      }
    } else if (number !== undefined) {
      out.push({ type: 'number', text: number });
    }
  }
  pushText(source.slice(cursor));
  return out;
}

/** لا رابط داخل رابط — يبقى نصّه */
function unlink(node: Inline): Inline[] {
  return node.type === 'link' ? node.children : [node];
}

/** العنوان العاري يُختصر: رابط فيسبوك واحد يملأ ثلاثة أسطر ولا يقول شيئاً */
function shortUrl(href: string): string {
  const { pathname, search } = new URL(href);
  const path = pathname === '/' ? '' : pathname + search;
  return hostOf(href) + (path.length > 24 ? `${path.slice(0, 23)}…` : path);
}

// ══════════════════ الكتل ══════════════════

const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*$/;
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const FENCE = /^\s*(?:```|~~~)/;
const QUOTE = /^\s*>\s?(.*)$/;
const BULLET = /^(\s*)[-*+•]\s+(.*)$/;
const NUMBER = /^(\s*)([\d٠-٩]{1,9})[.)]\s+(.*)$/;
/** سطر الشُّرَط تحت ترويسة الجدول — وقد يكون ناقصاً والجواب يتدفّق */
const TABLE_RULE = /^[\s:|-]+$/;

interface Marker {
  indent: number;
  ordered: boolean;
  start: number;
  text: string;
}

function marker(line: string): Marker | null {
  if (RULE.test(line)) return null;
  const bullet = BULLET.exec(line);
  if (bullet) {
    return { indent: width(bullet[1]!), ordered: false, start: 1, text: bullet[2]! };
  }
  const number = NUMBER.exec(line);
  if (!number) return null;
  const digits = number[2]!.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
  return { indent: width(number[1]!), ordered: true, start: Number(digits), text: number[3]! };
}

const width = (space: string) => space.replace(/\t/g, '    ').length;
const blank = (line: string | undefined) => line === undefined || line.trim() === '';

/** ترويسة جدول: تحتها سطر الشُّرَط، أو لم يصل ما تحتها بعد */
function isTable(lines: string[], index: number): boolean {
  const line = lines[index]!;
  if (!line.includes('|')) return false;
  const next = lines[index + 1];
  if (blank(next)) return line.trim().startsWith('|') && lines.slice(index + 1).every(blank);
  if (!TABLE_RULE.test(next!) || !next!.includes('|')) return false;
  return next!.includes('-') || index + 2 >= lines.length;
}

function cells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return inner.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
}

export function parseMarkdown(source: string): Block[] {
  return parseLines(source.replace(/\r\n?/g, '\n').split('\n'));
}

function parseLines(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    if (blank(line)) {
      i += 1;
      continue;
    }

    if (FENCE.test(line)) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !FENCE.test(lines[i]!)) body.push(lines[i++]!);
      i += 1;
      blocks.push({ type: 'code', text: body.join('\n') });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', content: parseInline(heading[1]!) });
      i += 1;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({ type: 'rule' });
      i += 1;
      continue;
    }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) body.push(QUOTE.exec(lines[i++]!)![1]!);
      blocks.push({ type: 'quote', blocks: parseLines(body) });
      continue;
    }

    if (isTable(lines, i)) {
      const head = cells(line);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.includes('|')) {
        const row = cells(lines[i++]!);
        // خليةٌ زائدة تُضمّ إلى الأخيرة ولا تُحذف: رقمٌ يختفي أسوأ من عمودٍ مزدحم
        if (row.length > head.length) row.push(row.splice(head.length - 1).join(' | '));
        rows.push(head.map((_, column) => parseInline(row[column] ?? '')));
      }
      blocks.push({ type: 'table', head: head.map(parseInline), rows });
      continue;
    }

    const first = marker(line);
    if (first) {
      const [list, next] = parseList(lines, i, first);
      blocks.push(list);
      i = next;
      continue;
    }

    // كل سطر فقرة: النموذج يفصل الأسطر قصداً، ودمجها يُضيع ما أراد
    blocks.push({ type: 'paragraph', content: parseInline(line.trim()) });
    i += 1;
  }

  return blocks;
}

function parseList(lines: string[], from: number, first: Marker): [Block, number] {
  const items: ListItem[] = [];
  let i = from;

  while (i < lines.length) {
    const current = marker(lines[i]!);
    if (!current || current.indent !== first.indent || current.ordered !== first.ordered) break;
    i += 1;

    // ما تحت العنصر مزاحاً عنه يتبعه، ولو فصل بينهما سطرٌ فارغ
    const nested: string[] = [];
    while (i < lines.length) {
      let next = i;
      while (next < lines.length && blank(lines[next])) next += 1;
      if (next >= lines.length) break;
      const indent = width(/^\s*/.exec(lines[next]!)![0]);
      if (indent <= first.indent) break;
      nested.push(...lines.slice(i, next + 1));
      i = next + 1;
    }
    items.push({ content: parseInline(current.text), children: parseLines(dedent(nested)) });

    // سطرٌ فارغ بين عنصرين لا يقطع القائمة
    let next = i;
    while (next < lines.length && blank(lines[next])) next += 1;
    const following = next < lines.length ? marker(lines[next]!) : null;
    if (following?.indent === first.indent && following.ordered === first.ordered) i = next;
  }

  return [{ type: 'list', ordered: first.ordered, start: first.start, items }, i];
}

function dedent(lines: string[]): string[] {
  const expanded = lines.map((line) => line.replace(/^\s*/, (space) => ' '.repeat(width(space))));
  const indents = expanded.filter((line) => !blank(line)).map((line) => line.search(/\S/));
  const least = Math.min(...indents);
  return expanded.map((line) => line.slice(least));
}

// ══════════════════ نصٌّ صرف للنسخ ══════════════════

export function inlineText(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      if (!('children' in node)) return node.text;
      if (node.type !== 'link') return inlineText(node.children);
      return node.bare ? node.href : `${inlineText(node.children)} (${node.href})`;
    })
    .join('');
}

/** الجواب بلا رموز تنسيق — لما لا يقبل إلا النصّ، كواتساب */
export function toPlainText(blocks: Block[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case 'heading':
        case 'paragraph':
          return inlineText(block.content);
        case 'code':
          return block.text;
        case 'rule':
          return '';
        case 'quote':
          return toPlainText(block.blocks);
        case 'table':
          return [block.head, ...block.rows]
            .map((row) => row.map(inlineText).join(' | '))
            .join('\n');
        case 'list':
          return block.items
            .map((item, index) => {
              const sign = block.ordered ? `${block.start + index}.` : '•';
              const nested = toPlainText(item.children);
              const below = nested && `\n${nested.replace(/^(?=.)/gm, '   ')}`;
              return `${sign} ${inlineText(item.content)}${below}`;
            })
            .join('\n');
      }
    })
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
