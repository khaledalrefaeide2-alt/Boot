'use client';

import { useId, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Check, Copy, ExternalLink, FileSpreadsheet, Link2, Newspaper } from 'lucide-react';
import Link from 'next/link';
import type { PostListItemView } from '@/components/posts/post-card';
import { PostSnippet } from '@/components/posts/post-snippet';
import { Button } from '@/components/ui/button';
import { LinkButton } from '@/components/ui/link-button';
import { ErrorState, SkeletonRows } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { api, ApiClientError, buildQuery } from '@/lib/api-client';
import { useCan } from '@/lib/auth/permissions-client';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { linkViewParams, type LinkCollection, type LinkView } from '@/lib/domain/link-collection';
import { arabicPlural, cn, formatDate, formatNumber, safeExternalUrl } from '@/lib/utils';

const PAGE_SIZE = 20;

const linksWord = (count: number) =>
  arabicPlural(count, { one: 'رابط', two: 'رابطين', few: 'روابط', many: 'رابطاً' });

interface PostsPage {
  posts: Pick<PostListItemView, 'id' | 'url' | 'text' | 'publishedAt' | 'account' | 'platform'>[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * كلّ الروابط التي جمعها المساعد.
 *
 * الشريحة المختارة تحكم القائمة والنسخ وExcel معاً: من استبعد لفظاً مشابهاً
 * لا ينسخ ما استبعده.
 */
export function LinksCard({ collection }: { collection: LinkCollection }) {
  const toast = useToast();
  const titleId = useId();
  const canExport = useCan(PERMISSIONS.REPORTS_EXPORT);
  const [selected, setSelected] = useState(0);
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);

  const { filters, views } = collection;
  const view = views[selected] ?? views[0]!;
  const params = linkViewParams(collection, view);

  const query = useInfiniteQuery({
    queryKey: ['assistant-links', params],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.get<PostsPage>(buildQuery('/api/posts', { ...params, page: pageParam, pageSize: PAGE_SIZE })),
    getNextPageParam: (last) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
  });
  const posts = query.data?.pages.flatMap((page) => page.posts) ?? [];
  const total = query.data?.pages[0]?.total ?? view.count;

  function select(index: number) {
    setSelected(index);
    setCopied(false);
  }

  async function copyAll() {
    setCopying(true);
    const request = api.get<{ urls: string[]; truncated: boolean }>(buildQuery('/api/posts/links', params));
    try {
      /*
       * الوعد يُسلَّم للحافظة قبل أن يصل الجواب: Safari يرفض النسخ إن مضى
       * بينه وبين الضغطة طلبٌ إلى الخادم.
       */
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
        const blob = request.then(({ urls }) => new Blob([urls.join('\n')], { type: 'text/plain' }));
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      } else {
        await navigator.clipboard.writeText((await request).urls.join('\n'));
      }
      const { urls, truncated } = await request;
      setCopied(true);
      toast.success(
        `نُسخ ${formatNumber(urls.length)} ${linksWord(urls.length)}`,
        truncated ? 'هذا أقصى ما يُنسخ دفعةً واحدة. للباقي ضيّق الفترة.' : undefined,
      );
    } catch {
      const failure = await request.then(() => null, (error: unknown) => error);
      toast.error(
        'تعذّر نسخ الروابط',
        failure instanceof ApiClientError ? failure.message : 'جرّب ثانيةً، أو نزّل ملف Excel.',
      );
    } finally {
      setCopying(false);
    }
  }

  const asked = views.map((item, index) => ({ item, index })).filter(({ item }) => item.kind !== 'similar');
  const similar = views.map((item, index) => ({ item, index })).filter(({ item }) => item.kind === 'similar');

  return (
    <section aria-labelledby={titleId} className="mt-3 overflow-hidden rounded-lg border border-border bg-background">
      <header className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-b border-border bg-surface-2 px-3 py-2.5">
        <Link2 className="h-4 w-4 shrink-0 self-center text-primary" aria-hidden />
        <h3 id={titleId} className="text-sm font-semibold text-heading">
          روابط المنشورات <span className="num">({formatNumber(total)})</span>
        </h3>
        <p className="text-xs text-muted-foreground">
          {collection.accounts && <>{collection.accounts} · </>}
          <Period filters={filters} />
        </p>
      </header>

      {views.length > 1 && (
        <div className="space-y-2 border-b border-border px-3 py-2.5">
          <Chips
            label={views.some((item) => item.kind === 'group') ? 'تصفية حسب المجموعة' : 'تصفية حسب اللفظ'}
            items={asked}
            selected={selected}
            onSelect={select}
          />
          {similar.length > 0 && <Chips label="ألفاظ مشابهة" items={similar} selected={selected} onSelect={select} />}
        </div>
      )}

      {/* قبل القائمة لا بعدها: القائمة تصل بعد الجواب فتدفع ما تحتها خارج الشاشة */}
      <div className="flex flex-wrap gap-2 border-b border-border bg-surface px-3 py-2.5">
        <Button size="sm" onClick={() => void copyAll()} loading={copying} disabled={total === 0}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          <span aria-live="polite">{copied ? 'نُسخت الروابط' : 'نسخ كل الروابط'}</span>
        </Button>
        {canExport && (
          <LinkButton
            as="a"
            variant="secondary"
            size="sm"
            href={buildQuery('/api/reports/export', { ...params, format: 'excel' })}
          >
            <FileSpreadsheet aria-hidden />
            تنزيل Excel
          </LinkButton>
        )}
        {/* شاشة المنشورات تقبل حساباً واحداً ومجموعةً واحدة؛ ورابطٌ بأوّل اثنين يعرض نصف ما في البطاقة */}
        {(params.accountId?.length ?? 0) < 2 && (params.groupId?.length ?? 0) < 2 && (
          <LinkButton variant="ghost" size="sm" href={buildQuery('/posts', params)}>
            <Newspaper aria-hidden />
            فتح في المنشورات
          </LinkButton>
        )}
      </div>

      {query.isPending ? (
        <div className="p-3">
          <SkeletonRows rows={3} />
        </div>
      ) : query.isError ? (
        <ErrorState
          title="تعذّر تحميل الروابط"
          className="py-6"
          action={
            <Button variant="secondary" size="sm" onClick={() => void query.refetch()}>
              إعادة المحاولة
            </Button>
          }
        />
      ) : posts.length === 0 ? (
        <p className="px-3 py-6 text-center text-sm text-muted-foreground">لا منشورات في هذا الاختيار.</p>
      ) : (
        <div className="max-h-80 overflow-y-auto" tabIndex={0} role="region" aria-label="قائمة الروابط">
          <ol className="divide-y divide-border">
            {posts.map((post) => {
              const href = safeExternalUrl(post.url);
              return (
                <li key={post.id} className="px-3 py-2.5 text-sm">
                  <p className="text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">{post.account?.name}</span>
                    {' · '}
                    {post.platform?.name}
                    {' · '}
                    {formatDate(post.publishedAt)}
                  </p>
                  {post.text && (
                    <p className="mt-0.5 line-clamp-2 leading-relaxed">
                      <PostSnippet text={post.text} query={view.q} limit={140} />
                    </p>
                  )}
                  {href ? (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-0.5 inline-flex min-h-6 max-w-full items-center gap-1 text-xs text-primary hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      <bdi dir="ltr" className="truncate">
                        {href.replace(/^https?:\/\/(www\.)?/, '')}
                      </bdi>
                      <span className="sr-only">(يفتح في تبويب جديد)</span>
                    </a>
                  ) : (
                    <Link
                      href={`/posts/${post.id}`}
                      className="mt-0.5 inline-flex min-h-6 items-center text-xs text-muted-foreground underline"
                    >
                      بلا رابط خارجي — افتحه في المنصة
                    </Link>
                  )}
                </li>
              );
            })}
          </ol>
          {query.hasNextPage && (
            <div className="border-t border-border p-2 text-center">
              <Button
                variant="ghost"
                size="sm"
                loading={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                عرض المزيد (باقٍ {formatNumber(total - posts.length)})
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Period({ filters }: { filters: LinkCollection['filters'] }) {
  if (filters.range === 'all') return 'كل ما في المنصة';
  return (
    <>
      {filters.from && <>من <span className="num whitespace-nowrap">{filters.from}</span> </>}
      {filters.to && <>إلى <span className="num whitespace-nowrap">{filters.to}</span></>}
    </>
  );
}

function Chips({
  label,
  items,
  selected,
  onSelect,
}: {
  label: string;
  items: { item: LinkView; index: number }[];
  selected: number;
  onSelect: (index: number) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      {items[0]?.item.kind === 'similar' && <span className="text-xs text-muted-foreground">{label}:</span>}
      {items.map(({ item, index }) => (
        <button
          key={index}
          type="button"
          aria-pressed={index === selected}
          onClick={() => onSelect(index)}
          className={cn(
            'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium pointer-coarse:min-h-11',
            index === selected
              ? 'border-primary bg-primary-soft text-primary-soft-foreground'
              : 'border-border bg-surface text-foreground hover:bg-surface-2',
          )}
        >
          <bdi>{item.label}</bdi>
          <span className="num">{formatNumber(item.count)}</span>
        </button>
      ))}
    </div>
  );
}
