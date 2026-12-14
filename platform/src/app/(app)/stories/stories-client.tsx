'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowUpLeft, CalendarDays, Flame, Layers, LayoutGrid, List, Users } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Segmented } from '@/components/ui/button-group';
import { EmptyState, ErrorState, SkeletonCards } from '@/components/ui/states';
import { InfiniteSentinel } from '@/components/ui/infinite-scroll';
import {
  FilterBar,
  EMPTY_FILTERS,
  filtersToParams,
  type PostFilterState,
} from '@/components/filters/filter-bar';
import { useFilterOptions, EMPTY_OPTIONS } from '@/lib/hooks/use-filters';
import { STANCE_METRIC } from '@/lib/domain/constants';
import { api, ApiClientError, buildQuery } from '@/lib/api-client';
import { formatCompactNumber, formatDate, formatNumber, formatPercent } from '@/lib/utils';

interface StoryRow {
  id: string;
  headline: string;
  headlinePostId: string;
  posts: number;
  accounts: number;
  engagement: number;
  negative: number;
  positive: number;
  firstPostAt: string | null;
  lastPostAt: string | null;
}

interface StoriesResponse {
  stories: StoryRow[];
  page: number;
  pageSize: number;
  hasMore: boolean;
}

const PAGE_SIZE = 20;

/** أطول ما يُعرض من نصّ المنشور في بطاقة الحدث */
const HEADLINE_CHARS = 240;

/**
 * الأحداث — خبرٌ واحد بدل خمسين بطاقة.
 *
 * ★ الحدث بلا عنوان في القاعدة.
 *
 *   العنوان هنا نصُّ أعلى منشورات الحدث تفاعلاً **ممّا يراه القارئ**، لا
 *   نصٌّ محفوظ. ولو حُفظ لعُرض لصاحب النطاق المحدود نصُّ منشورٍ من حسابٍ
 *   لا يملك فتحه — وهو تسريبُ محتوىً مقروء لا تسريبُ رقم.
 *
 * ★ والحدث من منشورٍ واحد لا يُعرض.
 *
 *   التجميع يفتح عنقوداً لكلّ منشورٍ لا يجد له نظيراً، فأكثر ما في الجدول
 *   عناقيدُ من عضوٍ واحد. وعرضها يملأ الشاشة بما هو موجودٌ أصلاً في شاشة
 *   المنشورات، ويُخفي الأحداث الحقيقية بينها.
 */
export function StoriesClient() {
  const [filters, setFilters] = useState<PostFilterState>(EMPTY_FILTERS);
  const [sort, setSort] = useState<'posts' | 'engagement' | 'negative'>('posts');

  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const optionsQuery = useFilterOptions();
  const params = { ...filtersToParams(filters), sort, pageSize: PAGE_SIZE };

  const query = useInfiniteQuery({
    queryKey: ['stories', params],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.get<StoriesResponse>(buildQuery('/api/stories', { ...params, page: pageParam })),
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });

  const stories = query.data?.pages.flatMap((page) => page.stories) ?? [];

  return (
    <>
      <PageHeader
        scenic
        eyebrow="الرصد الإعلامي"
        title="الأحداث"
        description="تابع كل خبر في مكان واحد، وقارن حجم التغطية وتفاعل الجمهور."
        leading={<Layers aria-hidden />}
      />

      <FilterBar
        className="mb-4"
        filters={filters}
        options={optionsQuery.data ?? EMPTY_OPTIONS}
        onChange={setFilters}
        onReset={() => setFilters(EMPTY_FILTERS)}
      />

      <div className="story-tools no-print">
        <h2>الأحداث المرصودة</h2>
        <Segmented
          className="story-sort"
          label="ترتيب الأحداث"
          value={sort}
          onChange={setSort}
          options={[
            { value: 'posts', label: 'الأكثر تناولاً' },
            { value: 'engagement', label: 'الأعلى تفاعلاً' },
            { value: 'negative', label: 'الأكثر نقداً' },
          ]}
          size="sm"
        />
        <Segmented
          className="story-layout"
          label="طريقة عرض الأحداث"
          value={layout}
          onChange={setLayout}
          size="sm"
          options={[
            { value: 'grid', label: <><LayoutGrid aria-hidden /><span className="sr-only">بطاقات</span></> },
            { value: 'list', label: <><List aria-hidden /><span className="sr-only">قائمة</span></> },
          ]}
        />
      </div>

      {query.isPending ? (
        <SkeletonCards count={6} />
      ) : query.isError ? (
        <Card>
          <ErrorState
            description={
              query.error instanceof ApiClientError ? query.error.message : 'تعذّر جلب الأحداث'
            }
            action={
              <Button variant="secondary" onClick={() => query.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        </Card>
      ) : stories.length === 0 ? (
        <Card>
          <EmptyState
            icon={Layers}
            title="لا أحداث في هذه الفترة"
            description="يُجمَّع الحدث من منشورين فأكثر متقاربَي النصّ، ويعتمد على الفهرسة الدلالية. وسّع النطاق الزمني، أو راجع «الإعدادات» إن كانت الفهرسة أو التجميع مطفأين."
          />
        </Card>
      ) : (
        <>
          <div className="story-results" data-layout={layout}>
            {stories.map((story) => <StoryCard key={story.id} story={story} />)}
          </div>

          <InfiniteSentinel
            hasMore={query.hasNextPage}
            isLoading={query.isFetchingNextPage}
            onLoad={() => query.fetchNextPage()}
            loaded={stories.length}
            label="حدثاً"
          />
        </>
      )}

      <p className="mt-4 text-2xs text-subtle-foreground">{STANCE_METRIC.caveat}</p>
    </>
  );
}

function StoryCard({ story }: { story: StoryRow }) {
  const share = story.posts > 0 ? (story.negative / story.posts) * 100 : 0;
  const first = story.firstPostAt && formatDate(story.firstPostAt);
  const last = story.lastPostAt && formatDate(story.lastPostAt);
  const date = first && last && first !== last ? `${first} – ${last}` : first || last;
  const headline = story.headline.trim();

  return (
    <article className="story-card print-avoid-break">
      <div className="story-meta">
        {date && (
          <span className="story-date"><CalendarDays size={15} aria-hidden />{date}</span>
        )}
        {story.negative > 0 && (
          <Badge tone={share >= 50 ? 'danger' : 'warning'} size="sm">
            <span className="num">{formatPercent(share)}</span> نقد
          </Badge>
        )}
      </div>
      <h3>
        <Link href={`/stories/${story.id}`} className="story-link">
          <bdi>{headline.slice(0, HEADLINE_CHARS) || 'منشور بلا نصّ — صورة أو فيديو'}
            {headline.length > HEADLINE_CHARS && '…'}</bdi>
          <span className="story-open no-print" aria-hidden><ArrowUpLeft size={18} /></span>
        </Link>
      </h3>
      <dl className="story-metrics">
        <div>
          <dt><Layers size={15} aria-hidden />المنشورات</dt>
          <dd className="num">{formatNumber(story.posts)}</dd>
        </div>
        <div>
          <dt><Users size={15} aria-hidden />الحسابات</dt>
          <dd className="num">{formatNumber(story.accounts)}</dd>
        </div>
        <div>
          <dt><Flame size={15} aria-hidden />التفاعل</dt>
          <dd title={formatNumber(story.engagement)}>{formatCompactNumber(story.engagement)}</dd>
        </div>
      </dl>
    </article>
  );
}
