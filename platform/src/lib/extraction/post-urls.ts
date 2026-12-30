import { accountHandles, handleKey, parsePostLink } from '@/lib/domain/post-link';

/**
 * ما طُلب بعينه من نتائج تشغيلةٍ بروابط — وما عداه يُرمى.
 *
 * ★ الاستيراد يكتب كلّ ما يصله على الحساب المرصود.
 *
 *   ورابطٌ لحسابٍ آخر كان يدخل منشوراً باسم حسابٍ لم ينشره، فيُفسد أرقامه
 *   في كلّ لوحة. فيُسقط ما أعلن المصدر أنّ صاحبه غير الحساب، وما لم يُطلب.
 *
 * وإكس خارج هذا: يُسحب يومٌ من حسابه بالبحث، فكلّ ما يصل منشوراته ودُفع ثمنه.
 */
export function keepRequestedPosts<T extends { url: string | null; externalId: string | null }>(
  rawItems: unknown[],
  posts: T[],
  postUrls: string[],
  account: { platformCode: string; username: string | null; url: string },
): T[] {
  if (postUrls.length === 0 || account.platformCode === 'x' || account.platformCode === 'twitter') return posts;

  const wanted = postUrls.flatMap((url) => parsePostLink(url) ?? []);
  const keys = new Set(wanted.map((link) => link.key));
  const ids = new Set(wanted.flatMap((link) => link.id ?? []));
  const foreign = foreignKeys(rawItems, account);

  const own = posts.filter((post) => {
    const key = parsePostLink(post.url)?.key;
    return !(key && foreign.has(key));
  });
  const exact = own.filter((post) => {
    const key = parsePostLink(post.url)?.key;
    return (key && keys.has(key)) || (post.externalId && ids.has(post.externalId));
  });
  /*
   * رابط فيسبوك الواحد قد يعود بمعرّفٍ آخر للمنشور نفسه (`pfbid…` يتبدّل).
   *
   * فالعنصر الوحيد لرابطٍ وحيد يُحفظ، ولا يُعتمد في الحملة بلا مراجعة —
   * `settleCampaignRun` يتركه «بانتظار المراجعة».
   */
  if (exact.length === 0 && account.platformCode === 'facebook' && postUrls.length === 1 && own.length === 1) {
    return own;
  }
  return exact;
}

/** مفاتيح ما أعلن المصدر أنّ صاحبه حسابٌ آخر */
function foreignKeys(rawItems: unknown[], account: { username: string | null; url: string }): Set<string> {
  const mine = new Set(accountHandles(account));
  const foreign = new Set<string>();
  if (mine.size === 0) return foreign;
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const owner = typeof item.ownerUsername === 'string' ? handleKey(item.ownerUsername) : '';
    const key = typeof item.url === 'string' ? parsePostLink(item.url)?.key : undefined;
    if (owner && key && !mine.has(owner)) foreign.add(key);
  }
  return foreign;
}
