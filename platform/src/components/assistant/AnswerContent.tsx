import { Table, TableWrapper, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { inlineText, type Block, type Inline } from '@/lib/assistant/markdown';
import { cn } from '@/lib/utils';

/*
 * رسم جواب المساعد.
 *
 * العناصر تُبنى في React من الكتل المقروءة، ولا يُحقن HTML من الجواب في
 * الصفحة: فيه نصوص منشورات كتبها أشخاص خارج المنصة، وعرضُها HTML يُنفّذها.
 */

/** خليّة كلها رقم — تُحاذى أرقامها وتُعزل إشارتها عن اتجاه السطر */
const NUMERIC = /^[+\-−]?[\d٠-٩][\d٠-٩.,٫٬]*\s?%?$/;

function InlineNodes({ nodes }: { nodes: Inline[] }) {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return node.text;
      case 'number':
        return (
          <span key={index} className="num whitespace-nowrap">
            {node.text}
          </span>
        );
      case 'code':
        return (
          <code key={index} className="rounded bg-surface-2 px-1 py-0.5 text-xs [unicode-bidi:isolate]">
            {node.text}
          </code>
        );
      case 'strong':
        return (
          <strong key={index} className="font-semibold text-heading">
            <InlineNodes nodes={node.children} />
          </strong>
        );
      case 'em':
        return (
          <em key={index}>
            <InlineNodes nodes={node.children} />
          </em>
        );
      case 'link': {
        /*
         * النطاق الحقيقي يُكتب بجوار النصّ.
         *
         * نصّ الرابط يكتبه النموذج، والنموذج قرأ منشورات الغرباء: «صفحة
         * الوزارة» قد تشير إلى نطاقٍ لا صلة له بها. فيرى القارئ إلى أين
         * يذهب قبل أن ينقر.
         */
        const named = node.bare || inlineText(node.children).trim().replace(/^www\./, '') === node.host;
        return (
          <a
            key={index}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            title={node.href}
            className="rounded-sm font-medium break-words text-primary-text underline decoration-1 underline-offset-4 hover:decoration-2"
          >
            {node.bare ? (
              <bdi dir="ltr">
                <InlineNodes nodes={node.children} />
              </bdi>
            ) : (
              <InlineNodes nodes={node.children} />
            )}
            {!named && (
              <span className="text-xs font-normal text-muted-foreground">
                {' ('}
                <bdi dir="ltr">{node.host}</bdi>)
              </span>
            )}
          </a>
        );
      }
    }
  });
}

export function AnswerContent({ blocks }: { blocks: Block[] }) {
  return blocks.map((block, index) => {
    switch (block.type) {
      case 'heading':
        return (
          <p key={index} role="heading" aria-level={3} className="mt-4 mb-1 text-sm font-bold text-heading first:mt-0">
            <InlineNodes nodes={block.content} />
          </p>
        );

      case 'paragraph':
        return (
          <p key={index} className="my-1.5 text-sm leading-relaxed">
            <InlineNodes nodes={block.content} />
          </p>
        );

      case 'list': {
        const Tag = block.ordered ? 'ol' : 'ul';
        return (
          <Tag
            key={index}
            {...(block.ordered ? { start: block.start } : {})}
            className={cn(
              'my-2 space-y-1.5 ps-6 text-sm leading-relaxed marker:text-muted-foreground',
              block.ordered ? 'list-decimal' : 'list-disc',
            )}
          >
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex}>
                <InlineNodes nodes={item.content} />
                <AnswerContent blocks={item.children} />
              </li>
            ))}
          </Tag>
        );
      }

      case 'table':
        return (
          <TableWrapper key={index} className="my-3 rounded-control border border-border">
            <Table>
              <THead>
                <tr>
                  {block.head.map((cell, column) => (
                    <TH key={column} className="h-10">
                      <InlineNodes nodes={cell} />
                    </TH>
                  ))}
                </tr>
              </THead>
              <TBody>
                {block.rows.map((row, rowIndex) => (
                  <TR key={rowIndex}>
                    {row.map((cell, column) => (
                      <TD key={column} className="max-w-72 py-2 align-top leading-relaxed">
                        {NUMERIC.test(inlineText(cell)) ? (
                          <span className="num">
                            <InlineNodes nodes={cell} />
                          </span>
                        ) : (
                          <InlineNodes nodes={cell} />
                        )}
                      </TD>
                    ))}
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrapper>
        );

      case 'quote':
        return (
          <blockquote key={index} className="my-2 border-s-2 border-border-strong ps-3 text-muted-foreground">
            <AnswerContent blocks={block.blocks} />
          </blockquote>
        );

      case 'code':
        return (
          <pre key={index} dir="auto" className="my-2 overflow-x-auto rounded-control bg-surface-2 p-3 text-xs leading-relaxed">
            {block.text}
          </pre>
        );

      case 'rule':
        return <hr key={index} className="my-3 border-border" />;
    }
  });
}
