'use client';

import { memo, useMemo, useRef } from 'react';
import { Bot, User } from 'lucide-react';
import { parseMarkdown } from '@/lib/assistant/markdown';
import type { LinkCollection } from '@/lib/domain/link-collection';
import { cn } from '@/lib/utils';
import { AnswerContent } from './AnswerContent';
import { CopyAnswer } from './CopyAnswer';
import { LinksCard } from './LinksCard';

export interface DisplayMessage {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  pending?: boolean;
  /**
   * ما يفعله المساعد الآن — «يبحث في الويب…» مثلاً.
   *
   * البحث يستغرق ثوانيَ لا يصل فيها حرفٌ واحد، وصمتُ عشرِ ثوانٍ يُقرأ
   * عطلاً: يُعاد تحميل الصفحة فيضيع جوابٌ دُفع ثمنه ولم يُعرض.
   */
  status?: string;
  /** بطاقات روابط جمعتها أدوات المساعد — تصل منفصلةً عن نصّ الجواب */
  links?: LinkCollection[];
}

/*
 * `memo`: الجواب يتدفّق عشرات المرات في الثانية، وكل مقطع يعيد رسم القائمة.
 * وبدونه تُقرأ أجوبة المحادثة كلها من جديد مع كل كلمة تصل.
 */
export const MessageBubble = memo(function MessageBubble({ message }: { message: DisplayMessage }) {
  const isUser = message.role === 'USER';
  const answer = useRef<HTMLDivElement>(null);
  const blocks = useMemo(
    () => (isUser ? [] : parseMarkdown(message.content)),
    [isUser, message.content],
  );

  return (
    <div className={cn('flex gap-3', isUser && 'flex-row-reverse')}>
      <div
        className={cn(
          'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
          isUser ? 'bg-surface-2 text-muted-foreground' : 'bg-primary-soft text-primary-soft-foreground',
        )}
        aria-hidden
      >
        {isUser ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
      </div>

      <div
        className={cn(
          'min-w-0 max-w-[min(46rem,85%)] rounded-lg px-4 py-3',
          isUser
            ? 'bg-surface-2 text-foreground'
            : 'border border-border bg-surface text-foreground shadow-elev-1',
        )}
      >
        <p className="sr-only">{isUser ? 'رسالتك' : 'رد المساعد'}</p>
        {isUser ? (
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{message.content}</p>
        ) : message.content ? (
          <div ref={answer}>
            <AnswerContent blocks={blocks} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{message.status ?? 'المساعد يفكّر…'}</p>
        )}

        {message.pending && message.content && (
          <span className="ms-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-primary align-middle" aria-hidden />
        )}

        {!isUser && !message.pending && message.content && (
          <div className="mt-2 border-t border-border pt-1.5">
            <CopyAnswer blocks={blocks} source={answer} />
          </div>
        )}

        {message.links?.map((collection, index) => (
          // eslint-disable-next-line react/no-array-index-key -- القائمة تُضاف إليها ولا يُعاد ترتيبها
          <LinksCard key={index} collection={collection} />
        ))}
      </div>
    </div>
  );
});
