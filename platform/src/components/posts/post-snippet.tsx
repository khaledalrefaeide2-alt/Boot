import { highlightSegments } from '@/lib/domain/search-highlight';
import { parseSearchTerms } from '@/lib/domain/search-terms';
import { truncate } from '@/lib/utils';
import cinema from './post-cinema.module.css';

/**
 * مقتطفُ المنشور — حول موضع المطابقة لا من أوّله.
 *
 * ★ البطاقة كانت تعرض أوّل مئتي حرفٍ دائماً.
 *
 *   فمن بحث عن كلمةٍ وردت في السطر العاشر يرى بطاقةً لا أثر فيها لما
 *   بحث عنه، فيسأل: لماذا ظهر هذا؟ ويفتح المنشور ليعرف، ثمّ يعود،
 *   ثمّ يفتح الذي بعده. وقائمةٌ لا تُجيب عن نفسها تُفتح بطاقةً بطاقة.
 *
 *   والمقتطف حول المطابقة، والكلمة فيه مُبرَزة، يُجيب قبل أن يُسأل.
 *
 * ★ والإبراز على الكلمة المجذَّرة كما في القاعدة.
 *
 *   فحدّ «وزارة» يُبرز «الوزارة» في النصّ — وهي المطابقة التي جرت
 *   فعلاً. ولو أُبرز بالمقارنة الحرفية لظهرت بطاقةٌ مطابِقةٌ بلا إبراز،
 *   فيُظنّ الإبراز معطّلاً أو المطابقة خاطئة.
 */
export function PostSnippet({
  text,
  query,
  limit = 220,
  styleLinks = false,
}: {
  text: string;
  styleLinks?: boolean;
  query?: string;
  /** حدُّ المعروض — البطاقة أربعة أسطر والجدول سطران */
  limit?: number;
}) {
  const parsed = parseSearchTerms(query);
  const { segments, clippedStart, clippedEnd } = highlightSegments(text, parsed, limit);

  if (segments.length === 0) return <>{truncate(text, limit)}</>;

  return (
    <>
      {clippedStart && '… '}
      {segments.map((segment, index) =>
        segment.match ? (
          <mark
            // eslint-disable-next-line react/no-array-index-key -- المقاطع مشتقّة من نصٍّ ثابت وترتيبها هو هويّتها
            key={index}
            className="rounded bg-warning-soft px-0.5 font-semibold text-warning"
          >
            {segment.text}
          </mark>
        ) : (
          // eslint-disable-next-line react/no-array-index-key -- كما أعلاه
          <span key={index}>
            {styleLinks
              ? segment.text.split(/(https?:\/\/[^\s]+)/gi).map((part, i) =>
                  i % 2 ? <bdi key={i} dir="ltr" className={cinema.url}>{part}</bdi> : part,
                )
              : segment.text}
          </span>
        ),
      )}
      {clippedEnd && ' …'}
    </>
  );
}
