import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ExternalLink, Layers, Play } from 'lucide-react';
import { prisma } from '@/lib/db';
import { getSession } from '@/lib/auth/session';
import { can, PERMISSIONS } from '@/lib/auth/rbac';
import { PageHeader } from '@/components/layout/page-header';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { AnalysisPanel } from '@/components/analysis/analysis-panel';
import { Badge } from '@/components/ui/badge';
import { METRIC_ICONS, StatCard, StatGrid } from '@/components/ui/stat-card';
import { Alert } from '@/components/ui/alert';
import {
  ENTITY_TYPE_LABELS,
  ENTITY_TYPE_TONE,
  POST_TYPE_LABELS,
  STANCE_METRIC,
  languageLabel,
} from '@/lib/domain/constants';
import { formatDateTime, formatNumber, safeExternalUrl } from '@/lib/utils';
import { MediaGallery } from '@/components/posts/media-gallery';
import { ClassificationBadge } from '@/components/posts/post-card';
import { getAccountScope, scopeAllows } from '@/lib/auth/account-scope';
import { LinkButton } from '@/components/ui/link-button';
import { AddToCampaignButton } from '@/components/campaigns/add-to-campaign';

export const metadata: Metadata = { title: 'تفاصيل المنشور' };

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border py-2.5 last:border-0">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-sm text-foreground">{children}</span>
    </div>
  );
}

export default async function PostDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSession();
  if (!can(user, PERMISSIONS.POSTS_VIEW)) notFound();

  const post = await prisma.post.findUnique({
    where: { id },
    include: {
      account: { select: { id: true, name: true, url: true, followersCount: true } },
      platform: { select: { id: true, name: true } },
      topic: { select: { id: true, name: true } },
      keywordLinks: { include: { keyword: { select: { id: true, term: true } } } },
      postEntities: {
        include: { entity: { select: { id: true, name: true, type: true } } },
        take: 12,
      },
      story: { select: { id: true, _count: { select: { posts: true } } } },
      extractionRun: { select: { id: true, createdAt: true } },
      reviewedBy: { select: { name: true } },
      analysis: true,
    },
  });

  if (!post) notFound();

  // المنشور خارج نطاق المستخدم لا يُعرض، ويُعامل كغير موجود
  if (!scopeAllows(await getAccountScope(), post.accountId)) notFound();
  const canReview = can(user, PERMISSIONS.POSTS_REVIEW);
  const canAnalyze = can(user, PERMISSIONS.POSTS_CLASSIFY);
  const canBrowseAccounts = can(user, PERMISSIONS.ACCOUNTS_VIEW);
  if (post.isHidden && !canReview) notFound();

  const mediaUrls = Array.isArray(post.mediaUrls) ? (post.mediaUrls as string[]) : [];

  return (
    <>
      <PageHeader
        title="تفاصيل المنشور"
        description={`${post.account.name} — ${post.platform.name}`}
        action={
          <>
            <AddToCampaignButton postId={post.id} />
            <LinkButton href={`/platforms/accounts/${post.account.id}`} variant="secondary">منشورات الحساب</LinkButton>
            {safeExternalUrl(post.url) && (
              <LinkButton href={safeExternalUrl(post.url)!} target="_blank" rel="noopener noreferrer" as="a">
                <ExternalLink className="h-4 w-4" aria-hidden />
                فتح في المنصة
              </LinkButton>
            )}
          </>
        }
      />

      {post.isHidden && (
        <Alert tone="warning" title="هذا المنشور مخفي" className="mb-4">
          مستبعد من كل اللوحات والإحصاءات والتقارير. يظهر لك لأنك تملك صلاحية المراجعة.
        </Alert>
      )}

      <StatGrid count={6} className="mb-4">
        <StatCard label="الإعجابات" value={post.likes} icon={METRIC_ICONS.likes} compact />
        <StatCard label="التعليقات" value={post.comments} icon={METRIC_ICONS.comments} compact />
        <StatCard label="المشاركات" value={post.shares} icon={METRIC_ICONS.shares} compact />
        <StatCard label="المشاهدات" value={post.views} icon={METRIC_ICONS.views} compact />
        <StatCard label="الحفظ" value={post.saves} icon={METRIC_ICONS.saves} compact />
        <StatCard
          label="إجمالي التفاعل"
          value={post.engagementTotal}
          icon={METRIC_ICONS.engagement}
          tone="primary"
          compact
        />
      </StatGrid>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="نص المنشور" />
          <CardBody>
            {post.text ? (
              <p className="whitespace-pre-wrap text-sm leading-loose text-foreground">{post.text}</p>
            ) : (
              <p className="text-sm text-subtle-foreground">منشور بلا نص</p>
            )}

            {/*
              المصغّرة المحفوظة تُنسب إلى الرابط الذي حُفظت منه بعينه —
              وهو `thumbnailUrl ?? imageUrl` كما في البطاقة. ونسبتُها إلى
              «الأولى» مهما كانت تعرض صورةً مكان أخرى حين يختلف الترتيب.
            */}
            <MediaGallery
              items={[post.imageUrl, ...mediaUrls]
                .filter((url, index, list): url is string => Boolean(url) && list.indexOf(url) === index)
                .slice(0, 12)
                .map((url) => ({
                  url,
                  mediaKey: url === (post.thumbnailUrl ?? post.imageUrl) ? post.mediaKey : null,
                }))}
            />

            {safeExternalUrl(post.videoUrl) && (
              <a
                href={safeExternalUrl(post.videoUrl)!}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 inline-flex items-center gap-2 text-sm text-primary-text hover:underline"
              >
                <Play className="h-4 w-4" aria-hidden />
                فتح رابط الفيديو
              </a>
            )}

            {post.hashtags.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-1.5 border-t border-border pt-4">
                {post.hashtags.map((tag) => (
                  <Link key={tag} href={`/posts?hashtag=${encodeURIComponent(tag)}&range=all`}>
                    <Badge tone="primary">#{tag}</Badge>
                  </Link>
                ))}
              </div>
            )}

            {post.keywordLinks.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">كلمات مكتشفة:</span>
                {post.keywordLinks.map((link) => (
                  <Link
                    key={link.keyword.id}
                    href={`/posts?keywordId=${link.keyword.id}&range=all`}
                  >
                    <Badge tone="info">{link.keyword.term}</Badge>
                  </Link>
                ))}
              </div>
            )}

            {/*
              الكيانات تُعرض كالكلمات المكتشفة ويفترقان في المصدر.

              الكلمة مطابقةٌ نصّية لقائمةٍ عرّفها الإداري، والكيان استخراجٌ
              من النموذج — فيُسمّى «كيانات مستخرجة» لا «كيانات»، ويصحبه
              النوع. ومن يرى «وزارة الكهرباء» تحت منشورٍ لا يذكرها يحتاج
              أن يعرف من قالها ليصحّحه.
            */}
            {/*
              الحدث يُعرض حين يكون فيه غير هذا المنشور.

              التجميع يفتح عنقوداً لكلّ منشورٍ لا يجد له نظيراً، فرابطٌ
              إلى حدثٍ عضوه الوحيد هو هذا المنشور يعد بشيء ثم يعيد القارئ
              إلى حيث كان.
            */}
            {post.story && post.story._count.posts > 1 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">جزء من حدث:</span>
                <Link href={`/stories/${post.story.id}`}>
                  <Badge tone="primary">
                    <Layers className="h-3 w-3" aria-hidden />
                    <span className="num">{formatNumber(post.story._count.posts)}</span> منشوراً
                    متقارباً
                  </Badge>
                </Link>
              </div>
            )}

            {post.postEntities.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">كيانات مستخرجة:</span>
                {post.postEntities.map((link) => (
                  <Link key={link.entity.id} href={`/entities/${link.entity.id}`}>
                    <Badge tone={ENTITY_TYPE_TONE[link.entity.type]}>
                      {link.entity.name}
                      <span className="text-2xs opacity-70">
                        {ENTITY_TYPE_LABELS[link.entity.type]}
                      </span>
                    </Badge>
                  </Link>
                ))}
              </div>
            )}
          </CardBody>
        </Card>

        {/*
          لوحة التحليل قبل بيانات المنشور مباشرةً: من يفتح منشوراً مرفوعاً
          من الرصد يريد أوّلاً «لماذا رُفع»، ثمّ تفاصيله.
        */}
        <AnalysisPanel
          postId={post.id}
          canAnalyze={canAnalyze}
          canCorrect={canReview}
          analysis={
            post.analysis
              ? {
                  stance: post.analysis.stance,
                  sentiment: post.analysis.sentiment,
                  confidence: post.analysis.confidence,
                  rationale: post.analysis.rationale,
                  target: post.analysis.target,
                  subject: post.analysis.subject,
                  evidence: post.analysis.evidence,
                  isMixed: post.analysis.isMixed,
                  isRelayedCriticism: post.analysis.isRelayedCriticism,
                  reviewReason: post.analysis.reviewReason,
                  themes: post.analysis.themes,
                  riskFlags: post.analysis.riskFlags,
                  riskSeverity: post.analysis.riskSeverity,
                  needsReview: post.analysis.needsReview,
                  // التصنيف التفصيلي
                  labels: post.analysis.labels,
                  severityLevel: post.analysis.severityLevel,
                  authorStance: post.analysis.authorStance,
                  rumorStatus: post.analysis.rumorStatus,
                  rumorConfidence: post.analysis.rumorConfidence,
                  hateTargetGroup: post.analysis.hateTargetGroup,
                  matchedKeywords: post.analysis.matchedKeywords,
                  isSarcasm: post.analysis.isSarcasm,
                  isQuoted: post.analysis.isQuoted,
                  isConstructive: post.analysis.isConstructive,
                  isDestructive: post.analysis.isDestructive,
                  coordinatedSuspected: post.analysis.coordinatedSuspected,
                  targetScope: post.analysis.targetScope,
                  negativeBasis: post.analysis.negativeBasis,
                  model: post.analysis.model,
                  createdAt: post.analysis.createdAt.toISOString(),
                }
              : null
          }
        />

        <Card>
          <CardHeader title="بيانات المنشور" />
          <CardBody className="py-1">
            <DetailRow label="المنصة">{post.platform.name}</DetailRow>
            <DetailRow label="الحساب">
              {/* الرابط لمن يملك تصفّح الدليل — ولغيره الاسم وحده */}
              {canBrowseAccounts ? (
                <Link href={`/accounts/${post.account.id}`} className="text-primary-text hover:underline">
                {post.account.name}
              </Link>
              ) : (
                post.account.name
              )}
            </DetailRow>
            <DetailRow label="الناشر">{post.authorName ?? '—'}</DetailRow>
            <DetailRow label="تاريخ النشر">{formatDateTime(post.publishedAt)}</DetailRow>
            <DetailRow label="نوع المنشور">{POST_TYPE_LABELS[post.postType]}</DetailRow>
            <DetailRow label="اللغة">{languageLabel(post.language)}</DetailRow>
            <DetailRow label="الدولة">{post.country ?? '—'}</DetailRow>
            <DetailRow label="الموقع">{post.location ?? '—'}</DetailRow>
            {/*
              الشارة من `ClassificationBadge` لا من `Badge` مباشرةً.

              صفحةُ المنشور والبطاقةُ والجدول تقول ثلاثتُها الشيء نفسه عن
              الحالة نفسها، ونسخةٌ رابعة هنا تعني أنّ إصلاح الخلط بين «لم
              يُصنَّف» و«لم يُحسم» أُصلح في ثلاثة مواضع وبقي في الرابع.
            */}
            <DetailRow label={STANCE_METRIC.compact}>
              <ClassificationBadge analysis={post.analysis} size="md" />
              {post.sentimentScore !== null && (
                <span className="num ms-2 text-xs text-muted-foreground">
                  {post.sentimentScore.toFixed(2)}
                </span>
              )}
            </DetailRow>
            {/*
              ★ و«قواعد لغوية» كانت تُقال عن منشورٍ لم يمرّ على شيء.

                الحقل `sentimentSource` فارغٌ في حالتين: منشورٌ صنّفته
                قواعد قديمة، ومنشورٌ لم يُصنَّف قطّ. والسطر كان يقرأ
                الفراغ «قواعد لغوية» في الحالين — فيخبر المراجع أنّ حكماً
                صدر، ويدفعه إلى تصحيح حكمٍ لا وجود له.
            */}
            <DetailRow label="مصدر التصنيف">
              {post.sentimentSource === 'MANUAL'
                ? 'تعديل يدوي'
                : post.sentimentSource === 'AI'
                  ? 'ذكاء اصطناعي'
                  : post.analysis === null
                    ? 'لم يُصنَّف بعد'
                    : 'قواعد لغوية'}
            </DetailRow>
            <DetailRow label="التصنيف">
              {post.topic ? (
                <Link href={`/posts?topicId=${post.topic.id}&range=all`} className="text-primary-text hover:underline">
                  {post.topic.name}
                </Link>
              ) : (
                'بلا تصنيف'
              )}
            </DetailRow>
            <DetailRow label="متابعو الحساب">
              <span className="num">
                {post.account.followersCount ? formatNumber(post.account.followersCount) : '—'}
              </span>
            </DetailRow>
            <DetailRow label="تاريخ الاستيراد">{formatDateTime(post.createdAt)}</DetailRow>
            {canReview && post.extractionRun && (
              <DetailRow label="عملية الاستخراج">
                <Link
                  href={`/admin/extractions/${post.extractionRun.id}`}
                  className="text-primary-text hover:underline"
                >
                  عرض العملية
                </Link>
              </DetailRow>
            )}
            {post.reviewedBy && (
              <DetailRow label="روجع بواسطة">{post.reviewedBy.name}</DetailRow>
            )}
          </CardBody>
        </Card>
      </div>

      {canReview && post.rawData ? (
        <Card className="mt-4">
          <CardHeader
            title="البيانات الخام"
            description="كما وصلت من النظام — تظهر لأصحاب صلاحية المراجعة فقط"
          />
          <CardBody>
            <pre className="ltr max-h-96 overflow-auto rounded-md border border-border bg-surface-2 p-3 text-xs leading-relaxed">
              {JSON.stringify(post.rawData, null, 2)}
            </pre>
          </CardBody>
        </Card>
      ) : null}
    </>
  );
}
