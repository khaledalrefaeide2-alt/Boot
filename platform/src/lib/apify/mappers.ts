import 'server-only';
import { createHash } from 'node:crypto';
import type { PostType } from '@/generated/prisma';
import { detectLanguage, extractHashtags } from '@/lib/analysis/text';
import { safeExternalUrl } from '@/lib/utils';

/**
 * تحويل عناصر Apify الخام إلى حقول المنشور عندنا.
 *
 * القواعد الحاكمة:
 *  - كل حقل غير متاح يبقى null، ولا يُفترض وجوده أبداً.
 *  - منشور واحد فاسد لا يُفشل العملية كاملة — يُتجاهل ويُحصى.
 *  - لا نستخرج التعليقات ولا نحللها إطلاقاً.
 */

export interface MappedPost {
  externalId: string | null;
  dedupeKey: string;
  url: string | null;
  text: string | null;
  publishedAt: Date | null;
  postType: PostType;
  language: string | null;
  country: string | null;
  location: string | null;
  authorName: string | null;
  imageUrl: string | null;
  videoUrl: string | null;
  thumbnailUrl: string | null;
  mediaUrls: string[] | null;
  likes: number;
  comments: number;
  shares: number;
  views: number;
  saves: number;
  /** مقاييس لم يرسلها المشغّل — صفرُها «غير متاح» لا «صفر» */
  missingMetrics: string[];
  hashtags: string[];
  /** عدد المتابعين إن أرجعه الـ Actor — يُحدَّث على مستوى الحساب */
  followersCount: number | null;
  /** صورة صاحب الحساب إن أرجعها الـ Actor — تُحدَّث على مستوى الحساب */
  authorAvatarUrl: string | null;
  /*
   * هل العنصر ردّ على منشور آخر؟
   *
   * لا يكفي وجود منشن في أوّل النصّ للحكم: منشور يبدأ بـ«@فلان شكراً» قد
   * يكون تغريدةً أصلية تخاطب شخصاً. فالحكم يُبنى على حقول المزوّد الصريحة،
   * والنصّ آخر ما يُلجأ إليه.
   */
  isReply: boolean;
  /** من رُدَّ عليه — يُميّز الردّ على الغير من متابعة سلسلة ذاتية */
  replyToUsername: string | null;
}

// ============================ أدوات قراءة آمنة ============================

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** قراءة أول قيمة نصية موجودة من بين عدة مسارات محتملة */
function pickString(source: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = readPath(source, key);
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

/** قراءة أول قيمة منطقية موجودة — يقبل النصّ 'true' كما يرسله بعض المزوّدين */
function pickBoolean(source: Record<string, unknown>, keys: string[]): boolean | null {
  for (const key of keys) {
    const value = readPath(source, key);
    if (typeof value === 'boolean') return value;
    if (value === 'true') return true;
    if (value === 'false') return false;
  }
  return null;
}

/** قراءة أول قيمة عددية موجودة */
function pickNumber(source: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = readPath(source, key);
    if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.round(value));
    if (typeof value === 'string') {
      const parsed = parseCompactNumber(value);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

/** قراءة قيمة عبر مسار منقوط مع دعم فهرسة المصفوفات: media.0.url */
function readPath(source: Record<string, unknown>, path: string): unknown {
  if (!path.includes('.')) return source[path];
  let current: unknown = source;
  for (const segment of path.split('.')) {
    if (Array.isArray(current)) {
      const index = Number.parseInt(segment, 10);
      if (Number.isNaN(index)) return undefined;
      current = current[index];
      continue;
    }
    const record = asRecord(current);
    if (!record) return undefined;
    current = record[segment];
  }
  return current;
}

/** تحويل "12.4K" أو "١٢٣" أو "1,234" إلى رقم */
function parseCompactNumber(value: string): number | null {
  const cleaned = value
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[,\s]/g, '')
    .trim();
  const match = cleaned.match(/^([\d.]+)\s*([KkMmثمأ]|ألف|الف|مليون)?$/);
  if (!match?.[1]) return null;
  const base = Number.parseFloat(match[1]);
  if (!Number.isFinite(base)) return null;
  const suffix = match[2]?.toLowerCase();
  if (suffix === 'k' || suffix === 'ألف' || suffix === 'الف') return Math.round(base * 1000);
  if (suffix === 'm' || suffix === 'مليون') return Math.round(base * 1_000_000);
  return Math.round(base);
}

/** تحويل أي صيغة تاريخ يرجعها الـ Actor إلى Date */
function parseDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') {
    // الطوابع الزمنية قد تكون بالثواني أو بالميلي ثانية
    const ms = value > 1e12 ? value : value * 1000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value === 'string' && value.trim()) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return null;
}

function pickDate(source: Record<string, unknown>, keys: string[]): Date | null {
  for (const key of keys) {
    const date = parseDate(readPath(source, key));
    if (date) return date;
  }
  return null;
}

/** جمع روابط الوسائط من الأشكال المختلفة التي ترجعها الـ Actors */
/**
 * هل هذا رابط ملف وسائط فعلي؟
 *
 * الـ Actors تضع الرابط الدائم للمنشور في حقول تبدو حقول وسائط
 * (attachments[].url مثلاً)، فيُخزَّن `facebook.com/photo/?fbid=...`
 * على أنه رابط صورة. المتصفح يطلبه فيستقبل صفحة HTML لا صورة، فتظهر
 * كل الوسائط مكسورة. لذلك نقبل ما يثبت أنه وسائط فقط:
 * مضيف شبكة توصيل معروف، أو مسار ينتهي بامتداد ملف وسائط.
 */
const MEDIA_HOSTS =
  /(^|\.)(fbcdn\.net|cdninstagram\.com|twimg\.com|licdn\.com|akamaihd\.net|cdninstagram\.net)$/i;

/** مضيفات صفحات المنصات — روابطها صفحات لا ملفات، مهما بدا الحقل */
const PLATFORM_PAGE_HOSTS =
  /(^|\.)(facebook\.com|fb\.com|fb\.watch|instagram\.com|twitter\.com|x\.com|t\.co)$/i;

const MEDIA_EXTENSION = /\.(jpe?g|png|gif|webp|avif|bmp|heic|mp4|mov|webm|m4v|mkv|m3u8)$/i;

/**
 * البحث العميق عن روابط الوسائط.
 *
 * الـ Actors تدفن روابط الملفات داخل كائنات متداخلة تختلف بنيتها من واحد
 * إلى آخر (thumbnailImage.uri داخل مرفق داخل منشور مثلاً)، فتعداد مسارات
 * ثابتة لا يكفي ويتعطّل مع أي تغيير في شكل المخرجات. لذلك نمشي في الكائن
 * كله ونلتقط ما يقع تحت مفتاح يدل على وسائط.
 *
 * ولأن المخرجات تحوي صوراً ليست صور المنشور — أشرطة معاينة التمرير في
 * الفيديو (sprite_uris) وصور الحسابات والأيقونات — نتخطّى تلك الفروع
 * بالاسم، وإلا ظهرت شريحة معاينة مكان صورة المنشور.
 */
const MEDIA_KEY =
  /^(thumbnail|thumbnailUrl|thumbnail_url|thumbnailImage|image|imageUrl|image_url|photo|photoImage|photo_image|picture|full_picture|displayUrl|display_url|previewImageUrl|preview_image|src|uri|url|playableUrl|playable_url|videoUrl|video_url)$/i;

/** فروع لا تحوي وسائط المنشور مهما بدت روابطها صحيحة */
const SKIP_BRANCH =
  /(sprite|scrubber|profile|avatar|owner|actor|page_info|reaction|emoji|icon|badge|logo|favicon|watermark)/i;

function collectMediaDeep(value: unknown, depth = 0, found: string[] = []): string[] {
  if (depth > 6 || found.length >= 20) return found;

  if (Array.isArray(value)) {
    for (const item of value) collectMediaDeep(item, depth + 1, found);
    return found;
  }

  const record = asRecord(value);
  if (!record) return found;

  for (const [key, child] of Object.entries(record)) {
    if (SKIP_BRANCH.test(key)) continue;
    if (typeof child === 'string') {
      if (MEDIA_KEY.test(key) && isMediaUrl(child) && !found.includes(child)) found.push(child);
    } else {
      collectMediaDeep(child, depth + 1, found);
    }
  }

  return found;
}

/** هل الرابط ملف فيديو؟ الصور والفيديو يُفصلان بالامتداد */
function looksLikeVideo(url: string): boolean {
  return /\.(mp4|mov|webm|m4v|mkv|m3u8)(\?|$)/i.test(url);
}

/** يُبقي الرابط إن كان وسائط فعلية، وإلا يُهمله */
function keepMedia(value: string | null): string | null {
  return isMediaUrl(value) ? value : null;
}

export function isMediaUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (PLATFORM_PAGE_HOSTS.test(parsed.hostname)) return false;
  if (MEDIA_HOSTS.test(parsed.hostname)) return true;
  return MEDIA_EXTENSION.test(parsed.pathname);
}

function collectMediaUrls(source: Record<string, unknown>, keys: string[]): string[] {
  const urls: string[] = [];

  for (const key of keys) {
    const value = readPath(source, key);
    if (typeof value === 'string' && value.startsWith('http')) {
      urls.push(value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string' && item.startsWith('http')) {
          urls.push(item);
        } else {
          const record = asRecord(item);
          if (!record) continue;
          const nested = pickString(record, ['url', 'src', 'image', 'thumbnail', 'displayUrl', 'media_url']);
          if (nested?.startsWith('http')) urls.push(nested);
        }
      }
    }
  }

  return Array.from(new Set(urls.filter(isMediaUrl))).slice(0, 20);
}

/** مفتاح منع التكرار: المعرّف الخارجي، أو بصمة الرابط، أو بصمة المحتوى */
function buildDedupeKey(externalId: string | null, url: string | null, text: string | null): string {
  if (externalId) return `id:${externalId}`;
  if (url) return `url:${createHash('sha1').update(url).digest('hex')}`;
  if (text) return `txt:${createHash('sha1').update(text).digest('hex')}`;
  return `rnd:${createHash('sha1').update(`${Date.now()}${Math.random()}`).digest('hex')}`;
}

/** تحديد نوع المنشور من الوسائط والحقول المتاحة */
/**
 * نوع المنشور من شكل رابطه الدائم.
 * الرابط لا يصلح لعرض الوسائط، لكنه يصف نوعها بدقة: /reel/ ريل،
 * و/photo/ صورة، و/videos/ فيديو. بدونه تصير كل هذه المنشورات «نصاً».
 */
function typeFromPermalink(url: string | null): PostType | null {
  if (!url) return null;
  if (/\/reel(s)?\//i.test(url)) return 'REEL';
  if (/\/(videos?|watch)\//i.test(url) || /fb\.watch\//i.test(url)) return 'VIDEO';
  if (/\/photo(s)?(\/|\?)/i.test(url)) return 'IMAGE';
  if (/instagram\.com\/(p|tv)\//i.test(url)) return 'IMAGE';
  if (/instagram\.com\/reel\//i.test(url)) return 'REEL';
  return null;
}

function resolvePostType(
  source: Record<string, unknown>,
  hasVideo: boolean,
  hasImage: boolean,
  mediaCount: number,
  text: string | null,
  permalink: string | null = null,
): PostType {
  const declared = pickString(source, ['type', 'postType', 'mediaType', 'product_type', '__typename']);
  if (declared) {
    const value = declared.toLowerCase();
    if (value.includes('reel') || value.includes('clips')) return 'REEL';
    if (value.includes('story')) return 'STORY';
    if (value.includes('video')) return 'VIDEO';
    if (value.includes('sidecar') || value.includes('album') || value.includes('carousel')) return 'ALBUM';
    if (value.includes('photo') || value.includes('image')) return 'IMAGE';
    if (value.includes('link') || value.includes('share')) return 'LINK';
  }

  if (hasVideo) return 'VIDEO';
  if (mediaCount > 1) return 'ALBUM';
  if (hasImage) return 'IMAGE';

  // الوسائط قد تُرفض لأن رابطها صفحة لا ملف، والرابط الدائم يبقى دالاً على النوع
  const fromLink = typeFromPermalink(permalink);
  if (fromLink) return fromLink;

  if (pickString(source, ['link', 'externalLink', 'linkUrl'])) return 'LINK';
  if (text) return 'TEXT';
  return 'OTHER';
}

/*
 * مفاتيح الصورة الشخصية.
 *
 * `picture` وحدها لا تكفي مفتاحاً: فيسبوك يسمّي صورة المنشور
 * `full_picture` كذلك. فيلزم أن يقترن بما يدلّ على الحساب — profile أو
 * avatar أو owner أو author أو user أو page.
 */
const PROFILE_IMAGE_KEY =
  /^(profile|avatar)|(?:profile|avatar)(?:pic|picture|image|photo|url)|^(?:owner|author|user|page)(?:profile|avatar|pic|picture|image|photo)/i;

/** فرعٌ يُرجَّح أن تكون الصورة الشخصية داخله */
const PROFILE_BRANCH = /^(author|user|owner|page|account|profile|actor|pageInfo|page_info)$/i;

/*
 * داخل فرع الحساب يكفي مفتاحٌ عامّ.
 *
 * `author.picture` صورةُ صاحبِ المنشور بلا لبس، فالفرع قاله. والحارس
 * الحقيقي هو `isMediaUrl`: `author.url` رابطُ صفحةٍ لا ملف، فيُرفض قبل أن
 * يصل — ولذلك يجوز قبول `url` هنا أصلاً.
 */
const GENERIC_IMAGE_KEY = /^(pic|picture|image|photo|img|url|src|uri|imageUrl|photoUrl)$/i;

/**
 * البحث عن الصورة الشخصية في عمق الكائن.
 *
 * الأقرب إلى السطح يفوز: `author.profilePicture` أولى من صورةٍ شخصية
 * لمعلّقٍ مدفونة في فرع بعيد.
 */
export function findProfileImage(value: unknown, depth = 0, inProfileBranch = false): string | null {
  if (depth > 4) return null;

  if (Array.isArray(value)) {
    for (const item of value.slice(0, 5)) {
      const found = findProfileImage(item, depth + 1, inProfileBranch);
      if (found) return found;
    }
    return null;
  }

  const record = asRecord(value);
  if (!record) return null;

  // المستوى الحالي أولاً، ثم النزول — فالأقرب إلى السطح يُفضَّل
  for (const [key, child] of Object.entries(record)) {
    if (typeof child !== 'string' || !isMediaUrl(child)) continue;
    if (PROFILE_IMAGE_KEY.test(key)) return child;
    if (inProfileBranch && GENERIC_IMAGE_KEY.test(key)) return child;
  }

  for (const [key, child] of Object.entries(record)) {
    if (typeof child === 'string') continue;
    const branch = PROFILE_BRANCH.test(key);
    /*
     * في الجذر لا يُنزَل إلا إلى فروع الحساب: النزول في كل فرع يصل إلى
     * وسائط المنشور ومرفقاته، فتصير صورة المنشور صورةَ الحساب.
     */
    if (depth === 0 && !branch) continue;
    const found = findProfileImage(child, depth + 1, inProfileBranch || branch);
    if (found) return found;
  }

  return null;
}

// ============================ المحوّل الموحّد ============================

/**
 * محوّل واحد يغطي المنصات الثلاث عبر قائمة مسارات محتملة لكل حقل.
 * هذا أمتن من محوّل لكل Actor، لأن الـ Actors تغيّر أسماء حقولها بين الإصدارات.
 */
export function mapApifyItem(raw: unknown, platformCode: string): MappedPost | null {
  const source = asRecord(raw);
  if (!source) return null;

  const text = pickString(source, [
    'text',
    'message',
    'caption',
    'content',
    'postText',
    'full_text',
    'description',
    'title',
  ]);

  // رابط المنشور يُرسم `href` — فلا يُقبل منه إلا http(s)
  const url = safeExternalUrl(pickString(source, [
    'url',
    'postUrl',
    'link',
    'permalink',
    'twitterUrl',
    'displayUrl',
    'post_url',
  ]));

  const externalId = pickString(source, [
    'id',
    'postId',
    'post_id',
    'shortCode',
    'shortcode',
    'legacyId',
    'conversationId',
    'facebookId',
  ]);

  // عنصر بلا نص وبلا رابط وبلا معرّف لا يصلح منشوراً
  if (!text && !url && !externalId) return null;

  /*
   * كشف الردّ.
   *
   * تُقرأ حقول المزوّد الصريحة أوّلاً بأسمائها المختلفة — لكلّ مشغّل
   * تسميته. وإن غابت كلّها، يُستدلّ بأن معرّف المحادثة يخالف معرّف
   * المنشور: في إكس، أوّلُ تغريدة في سلسلة يتطابق فيها المعرّفان، وكلّ
   * ما بعدها ردّ.
   */
  const replyToUsername = pickString(source, [
    'inReplyToUsername',
    'in_reply_to_username',
    'inReplyToScreenName',
    'in_reply_to_screen_name',
    'replyToUser',
  ]);

  const explicitReply = pickBoolean(source, [
    'isReply',
    'is_reply',
    'isReplyTweet',
    'isConversationReply',
  ]);

  const replyToId = pickString(source, [
    'inReplyToId',
    'in_reply_to_status_id',
    'inReplyToStatusId',
    'replyToId',
  ]);

  const conversationId = pickString(source, ['conversationId', 'conversation_id']);
  const ownId = pickString(source, ['id', 'postId', 'legacyId']);
  const threadContinuation = Boolean(
    conversationId && ownId && conversationId !== ownId,
  );

  const isReply = Boolean(
    explicitReply ?? (replyToUsername || replyToId || threadContinuation),
  );

  // كل رابط وسائط يمرّ بالتحقق: الحقل الذي يبدو حقل وسائط قد يحمل رابط صفحة
  const videoUrl = keepMedia(
    pickString(source, ['videoUrl', 'video_url', 'videoUrls.0', 'media.video_url', 'videoPlayUrl']),
  );

  const imageUrl = keepMedia(
    pickString(source, [
      'imageUrl',
      'image',
      'displayUrl',
      'thumbnailUrl',
      'media.image.uri',
      'images.0',
      'photos.0',
      'media.0.url',
    ]),
  );

  const mediaUrls = collectMediaUrls(source, [
    'images',
    'photos',
    'media',
    'attachments',
    'mediaUrls',
    'childPosts',
  ]);

  const thumbnailUrl = keepMedia(
    pickString(source, ['thumbnailUrl', 'thumbnail', 'previewImageUrl', 'displayUrl']),
  );

  const likes =
    pickNumber(source, [
      'likes',
      'likesCount',
      'likeCount',
      'favoriteCount',
      'reactionsCount',
      'reactions.like',
      'stats.likes',
      'engagement.likes',
    ]);

  const comments =
    pickNumber(source, [
      'comments',
      'commentsCount',
      'commentCount',
      'replyCount',
      'stats.comments',
      'engagement.comments',
    ]);

  const shares =
    pickNumber(source, [
      'shares',
      'sharesCount',
      'shareCount',
      'retweetCount',
      'reshareCount',
      'stats.shares',
    ]);

  const views =
    pickNumber(source, [
      'views',
      'viewCount',
      'videoViewCount',
      'videoPlayCount',
      'playCount',
      'impressions',
      'viewsCount',
    ]);

  const saves = pickNumber(source, ['saves', 'savesCount', 'bookmarkCount', 'saveCount']);

  const missingMetrics = Object.entries({ likes, comments, shares, views, saves })
    .filter(([, value]) => value === null)
    .map(([name]) => name);

  const authorName = pickString(source, [
    'author.name',
    'author',
    'user.name',
    'user.fullName',
    'ownerFullName',
    'ownerUsername',
    'pageName',
    'username',
    'authorName',
  ]);

  const publishedAt = pickDate(source, [
    'timestamp',
    'time',
    'date',
    'publishedAt',
    'createdAt',
    'created_at',
    'taken_at',
    'postedAt',
  ]);

  const country = pickString(source, ['country', 'countryCode', 'location.country', 'place.country']);
  const location = pickString(source, [
    'location',
    'locationName',
    'place.name',
    'place.full_name',
    'locationInfo.name',
  ]);

  const followersCount = pickNumber(source, [
    'followersCount',
    'author.followers',
    'user.followers_count',
    'user.followersCount',
    'ownerFollowersCount',
  ]);

  /*
   * صورة صاحب الحساب.
   *
   * بحثٌ عن نمط المفتاح لا قائمةُ مسارات ثابتة.
   *
   * القائمة الثابتة فشلت في أوّل تشغيل حقيقي: لكل مشغّل تسميته
   * (`profilePicture`، `profile_image_url_https`، `ownerProfilePicUrl`،
   * `pageProfilePicture`…)، وهي تتغيّر بين إصدارات المشغّل الواحد، ومن
   * يعدّدها يظلّ يلاحقها. أما نمط «مفتاحٌ فيه profile/avatar ويحمل رابط
   * صورة» فيصمد على التسميات كلها.
   *
   * وهي عكس `collectMediaDeep` تماماً: ذاك يتخطّى كل فرع اسمه profile أو
   * avatar عمداً — لأن صورة الحساب ليست صورة المنشور، ووقوعها مكانها كان
   * عطباً — وهذه تلتقط ذلك الفرع وحده. فالفرعان لا يتداخلان.
   */
  const authorAvatarUrl = findProfileImage(source);

  const hashtagsFromText = extractHashtags(text);
  const declaredHashtags = Array.isArray(source.hashtags)
    ? source.hashtags.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.replace(/^#/, ''))
    : [];
  const hashtags = Array.from(new Set([...hashtagsFromText, ...declaredHashtags])).slice(0, 50);

  // الحقول الصريحة أولاً، فإن خلت بحثنا في عمق الكائن عن أي وسائط صالحة
  const deepMedia = collectMediaDeep(source);
  const deepImages = deepMedia.filter((url) => !looksLikeVideo(url));
  const deepVideos = deepMedia.filter(looksLikeVideo);

  const resolvedVideoUrl = videoUrl ?? deepVideos[0] ?? null;
  const resolvedImageUrl =
    imageUrl ??
    mediaUrls.find((url) => !looksLikeVideo(url)) ??
    deepImages[0] ??
    null;
  const allMediaUrls = Array.from(new Set([...mediaUrls, ...deepMedia])).slice(0, 20);

  const postType = resolvePostType(
    source,
    Boolean(resolvedVideoUrl),
    Boolean(resolvedImageUrl),
    allMediaUrls.length,
    text,
    url,
  );

  return {
    externalId,
    dedupeKey: buildDedupeKey(externalId, url, text),
    url,
    text,
    publishedAt,
    postType,
    language: detectLanguage(text),
    country: country?.slice(0, 80) ?? null,
    location: location?.slice(0, 200) ?? null,
    authorName: authorName?.slice(0, 200) ?? null,
    imageUrl: resolvedImageUrl,
    videoUrl: resolvedVideoUrl,
    thumbnailUrl: thumbnailUrl ?? resolvedImageUrl,
    mediaUrls: allMediaUrls.length > 0 ? allMediaUrls : null,
    likes: likes ?? 0,
    comments: comments ?? 0,
    shares: shares ?? 0,
    views: views ?? 0,
    saves: saves ?? 0,
    missingMetrics,
    hashtags,
    followersCount,
    authorAvatarUrl,
    isReply,
    replyToUsername,
  };
}

/**
 * تحويل دفعة كاملة مع عزل الأخطاء.
 * لا يُرمى أي استثناء إلى الأعلى — تُحصى العناصر الفاشلة فقط.
 */
/**
 * وصف سبب رفض العنصر بما ينفع من يقرؤه.
 *
 * «بيانات غير كافية» صحيحة ولا تُفيد: من يرى «فشل 1» يريد أن يعرف ماذا
 * أعاد الـ Actor بالضبط. وأكثر ما يُرفض ليس منشوراً أصلاً بل كائن خطأ
 * يشرح فيه الـ Actor سبب تعثّره — صفحة خاصة، أو رابط لا يُقرأ، أو حساب
 * محجوب. فيُقرأ ذلك الحقل ويُعرض، وإن غاب عُرضت أسماء الحقول الموجودة
 * فعلاً ليُقارنها القارئ بما يتوقعه.
 */
function describeRejection(item: unknown): string {
  const record = asRecord(item);
  if (!record) return 'ليس كائناً — تجاهله المحوّل';

  const actorError = pickString(record, [
    'error',
    'errorDescription',
    'errorMessage',
    'reason',
    'statusMessage',
  ]);
  if (actorError) return `الـ Actor أعاد خطأً: ${actorError.slice(0, 200)}`;

  const keys = Object.keys(record);
  if (keys.length === 0) return 'كائن فارغ';
  return `لا يحمل نصاً ولا رابطاً ولا معرّفاً — حقوله: ${keys.slice(0, 10).join('، ')}`;
}

export function mapApifyItems(
  items: unknown[],
  platformCode: string,
): { posts: MappedPost[]; failed: number; failures: string[] } {
  const posts: MappedPost[] = [];
  const failures: string[] = [];
  let failed = 0;

  for (const [index, item] of items.entries()) {
    try {
      const mapped = mapApifyItem(item, platformCode);
      if (mapped) posts.push(mapped);
      else {
        failed += 1;
        if (failures.length < 10) {
          failures.push(`العنصر رقم ${index + 1}: ${describeRejection(item)}`);
        }
      }
    } catch (error) {
      failed += 1;
      if (failures.length < 10) {
        failures.push(
          `العنصر رقم ${index + 1}: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`,
        );
      }
    }
  }

  return { posts, failed, failures };
}
