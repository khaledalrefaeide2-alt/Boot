'use client';

import { useCallback, useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, LayoutGrid, List, ListChecks, Megaphone, Newspaper } from 'lucide-react';
import { AddToCampaignDialog } from '@/components/campaigns/add-to-campaign';
import { PageHeader } from '@/components/layout/page-header';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/button-group';
import { Select } from '@/components/ui/field';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { InfiniteSentinel } from '@/components/ui/infinite-scroll';
import { ConfirmDialog } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';
import { FilterBar, EMPTY_FILTERS, filtersToParams, type PostFilterState } from '@/components/filters/filter-bar';
import { useFilterOptions, EMPTY_OPTIONS } from '@/lib/hooks/use-filters';
import cinema from '@/components/posts/post-cinema.module.css';
import { PostCard, PostRow, PostTableHead } from '@/components/posts/post-card';
import { Table, TBody, TableWrapper } from '@/components/ui/table';
import { api, ApiClientError, buildQuery } from '@/lib/api-client';
import { formatNumber } from '@/lib/utils';
import type { PostListItemView } from '@/components/posts/post-card';
import { LinkButton } from '@/components/ui/link-button';

interface PostsResponse {
  posts: PostListItemView[];
  total: number;
  page: number;
  pageSize: number;
}

/** حجم الدفعة الواحدة في التمرير */
const PAGE_SIZE = 24;

const SORT_OPTIONS = [
  { value: 'publishedAt', label: 'الأحدث نشراً' },
  { value: 'engagementTotal', label: 'الأعلى تفاعلاً' },
  { value: 'likes', label: 'الأكثر إعجاباً' },
  { value: 'comments', label: 'الأكثر تعليقاً' },
  { value: 'shares', label: 'الأكثر مشاركة' },
  { value: 'views', label: 'الأكثر مشاهدة' },
];

export function PostsClient({
  initialFilters = {},
  canReview,
  canExport,
  canDelete,
  canLink,
}: {
  /** ما جاء في الرابط — منصةٌ أو حسابٌ أو فترة — فوق الفلاتر الفارغة */
  initialFilters?: Partial<PostFilterState>;
  canReview: boolean;
  canExport: boolean;
  canDelete: boolean;
  /** ربط المنشورات بالحملات */
  canLink: boolean;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [deleteTarget, setDeleteTarget] = useState<PostListItemView | null>(null);
  const [filters, setFilters] = useState<PostFilterState>(() => ({ ...EMPTY_FILTERS, ...initialFilters }));
  const [sort, setSort] = useState('publishedAt');
  const [view, setView] = useState<'cards' | 'table'>('cards');

  /*
   * التحديد بمعرّفات لا بمواضع: القائمة تطول بالتمرير وتُعاد بالفلاتر، ومن
   * اختار ثلاثة ثم غيّر الفلتر ليجد الرابع لا يفقد الثلاثة.
   */
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [linkIds, setLinkIds] = useState<string[] | null>(null);
  const closeLink = useCallback(() => setLinkIds(null), []);
  const stopSelecting = () => { setSelecting(false); setSelected(new Set()); };
  const toggle = (post: PostListItemView) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(post.id)) next.add(post.id);
      return next;
    });
  const selection = (post: PostListItemView) => (selecting ? { selected: selected.has(post.id), onToggle: toggle } : undefined);

  const optionsQuery = useFilterOptions();
  const params = { ...filtersToParams(filters), sort, pageSize: PAGE_SIZE };

  /*
   * قائمةٌ تتصل بالتمرير لا صفحاتٌ تُقلَّب.
   *
   * وتغيّر الفلاتر أو الترتيب يُغيّر `queryKey`، فتبدأ القائمة من أوّلها
   * تلقائياً — ولا حاجة إلى إعادة ضبط رقم صفحة باليد، وهي إعادةٌ تُنسى
   * فيبقى القارئ في الصفحة السابعة من نتائج لم تعد موجودة.
   */
  const query = useInfiniteQuery({
    queryKey: ['posts', params],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.get<PostsResponse>(buildQuery('/api/posts', { ...params, page: pageParam })),
    getNextPageParam: (last) =>
      last.page * last.pageSize < last.total ? last.page + 1 : undefined,
  });

  // صفحات مسطَّحة في قائمة واحدة — البطاقات والجدول يقرآن منها معاً
  const posts = query.data?.pages.flatMap((group) => group.posts) ?? [];
  const total = query.data?.pages[0]?.total ?? 0;

  /*
   * الحذف نهائي ولا رجعة فيه، فله حوار تأكيد يذكر صاحب المنشور.
   *
   * ومن أراد إخفاءً قابلاً للتراجع فله «مخفي» في شاشة المراجعة — وهما
   * بابان مختلفان عمداً: أحدهما يُخرج المنشور من العرض، والآخر يمحوه.
   */
  const deleteMutation = useMutation({
    mutationFn: (post: PostListItemView) => api.delete(`/api/posts/${post.id}`),
    onSuccess: () => {
      toast.success('حُذف المنشور');
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['posts'] });
    },
    onError: (error) => {
      toast.error('تعذّر الحذف', error instanceof ApiClientError ? error.message : undefined);
      setDeleteTarget(null);
    },
  });

  // تغيّر الفلاتر يُغيّر `queryKey` فتبدأ القائمة من أوّلها وحدها
  function updateFilters(next: PostFilterState) {
    setFilters(next);
  }

  const exportHref = buildQuery('/api/reports/export', {
    ...filtersToParams(filters),
    format: 'excel',
  });

  return (
    <>
      <PageHeader
        scenic
        eyebrow="الرصد الإعلامي"
        title="المنشورات"
        description={
          query.data
            ? `${formatNumber(total)} منشوراً مطابقاً للفلاتر الحالية`
            : 'كل المنشورات المستخرجة من المنصات المرصودة'
        }
        action={
          <>
            {/* اختيار شكل العرض حالةٌ واحدة من اثنتين لا زرّان مستقلّان */}
            <Segmented
              size="sm"
              label="شكل العرض"
              value={view}
              onChange={setView}
              options={[
                {
                  value: 'cards',
                  label: (
                    <>
                      <LayoutGrid className="h-4 w-4" aria-hidden />
                      <span className="sr-only">عرض البطاقات</span>
                    </>
                  ),
                },
                {
                  value: 'table',
                  label: (
                    <>
                      <List className="h-4 w-4" aria-hidden />
                      <span className="sr-only">عرض الجدول</span>
                    </>
                  ),
                },
              ]}
            />
            {canExport && (
              <LinkButton href={exportHref} variant="secondary" as="a">
                <Download className="h-4 w-4" aria-hidden />
                تصدير Excel
              </LinkButton>
            )}
          </>
        }
      />

      <FilterBar
        className="mb-4"
        filters={filters}
        options={optionsQuery.data ?? EMPTY_OPTIONS}
        onChange={updateFilters}
        onReset={() => updateFilters(EMPTY_FILTERS)}
      />

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 no-print">
        <Select
          wrapperClassName="w-52"
          value={sort}
          onChange={(event) => setSort(event.target.value)}
          aria-label="ترتيب النتائج"
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
        {canLink && !selecting && (
          <Button variant="secondary" startIcon={<ListChecks aria-hidden />} onClick={() => setSelecting(true)}>تحديد منشورات</Button>
        )}
      </div>

      {selecting && (
        <div className="sticky top-20 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-card border border-primary/40 bg-surface px-4 py-3 shadow-elev-2 no-print">
          <p className="me-auto text-sm font-semibold" aria-live="polite">المحدّد: <span className="num">{formatNumber(selected.size)}</span></p>
          <Button size="sm" variant="ghost" disabled={posts.length === 0} onClick={() => setSelected(new Set([...selected, ...posts.map((post) => post.id)]))}>
            تحديد المعروض
          </Button>
          <Button size="sm" variant="secondary" onClick={stopSelecting}>إنهاء</Button>
          <Button size="sm" startIcon={<Megaphone aria-hidden />} disabled={selected.size === 0 || selected.size > 500} onClick={() => setLinkIds([...selected])}>
            إضافة إلى حملة
          </Button>
          {selected.size > 500 && <p className="w-full text-xs text-danger" role="alert">الحدّ 500 منشور في المرّة. ألغِ تحديد بعضها.</p>}
        </div>
      )}

      {query.isPending ? (
        <Card>
          <SkeletonRows rows={8} />
        </Card>
      ) : query.isError ? (
        <Card>
          <ErrorState
            description={
              query.error instanceof ApiClientError ? query.error.message : 'تعذّر جلب المنشورات'
            }
            action={
              <Button variant="secondary" onClick={() => query.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        </Card>
      ) : posts.length === 0 ? (
        <Card>
          <EmptyState
            icon={Newspaper}
            title="لا توجد منشورات مطابقة"
            description="جرّب توسيع النطاق الزمني أو إزالة بعض الفلاتر، أو شغّل عملية استخراج جديدة."
            action={
              <LinkButton href="/admin/extractions" variant="secondary">عمليات الاستخراج</LinkButton>
            }
          />
        </Card>
      ) : view === 'cards' ? (
        <>
          {/* اعتمد عرض المساحة المتاحة بعد طي القائمة أو فتحها. */}
          <div className={cinema.postGrid}>
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                variant="cinematic"
                canReview={canReview}
                query={filters.q}
                onDelete={canDelete ? setDeleteTarget : undefined}
                onAddToCampaign={canLink ? (target) => setLinkIds([target.id]) : undefined}
                selection={selection(post)}
              />
            ))}
          </div>

          <InfiniteSentinel
            hasMore={Boolean(query.hasNextPage)}
            isLoading={query.isFetchingNextPage}
            onLoad={() => void query.fetchNextPage()}
            loaded={posts.length}
            total={total}
          />
        </>
      ) : (
        <Card>
          <TableWrapper>
            <Table>
              <PostTableHead selectable={selecting} />
              <TBody>
                {posts.map((post) => (
                  <PostRow key={post.id} post={post} query={filters.q} selection={selection(post)} />
                ))}
              </TBody>
            </Table>
          </TableWrapper>

          {/* الجدول يتصل بالتمرير كالبطاقات — مسارٌ واحد لا اثنان */}
          <InfiniteSentinel
            hasMore={Boolean(query.hasNextPage)}
            isLoading={query.isFetchingNextPage}
            onLoad={() => void query.fetchNextPage()}
            loaded={posts.length}
            total={total}
          />
        </Card>
      )}

      {linkIds && <AddToCampaignDialog postIds={linkIds} onClose={closeLink} onDone={selecting ? stopSelecting : undefined} />}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget)}
        title="حذف المنشور"
        message={`سيُحذف منشور «${deleteTarget?.account.name ?? ''}» نهائياً مع تحليله وتصنيفه. لا يمكن التراجع.`}
        confirmLabel="حذف المنشور"
        loading={deleteMutation.isPending}
      />
    </>
  );
}
