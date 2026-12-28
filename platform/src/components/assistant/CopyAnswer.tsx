'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { toPlainText, type Block } from '@/lib/assistant/markdown';

/**
 * نسخ الجواب بصيغتين معاً، والبرنامج يختار ما يفهمه عند اللصق.
 *
 * Word وGmail يأخذان المنسَّق فيبقى الجدول جدولاً، وواتساب يأخذ النصّ بلا
 * `**` ولا `|---|`.
 */
export function CopyAnswer({ blocks, source }: { blocks: Block[]; source: RefObject<HTMLElement | null> }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    const text = toPlainText(blocks);
    try {
      if (source.current && typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': new Blob([text], { type: 'text/plain' }),
            'text/html': new Blob([richHtml(source.current)], { type: 'text/html' }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(text);
      }
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('تعذّر النسخ', 'حدّد النص وانسخه يدوياً.');
    }
  }

  return (
    <Button variant="ghost" size="sm" onClick={() => void copy()} className="-ms-2 text-muted-foreground">
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite">{copied ? 'نُسخت الإجابة' : 'نسخ الإجابة'}</span>
    </Button>
  );
}

/** ما رُسم على الشاشة بلا أصنافه: لا تعني شيئاً خارجها، وحدود الجدول تُكتب صراحةً */
function richHtml(node: HTMLElement): string {
  const clone = node.cloneNode(true) as HTMLElement;
  for (const element of clone.querySelectorAll('*')) {
    if (element.matches('.num')) element.setAttribute('dir', 'ltr');
    element.removeAttribute('class');
    if (element.matches('table')) {
      element.setAttribute('border', '1');
      element.setAttribute('dir', 'rtl');
      element.setAttribute('style', 'border-collapse:collapse');
    }
    if (element.matches('th, td')) element.setAttribute('style', 'padding:4px 8px;text-align:right');
  }
  return `<div dir="rtl">${clone.innerHTML}</div>`;
}
