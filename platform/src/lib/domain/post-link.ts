/**
 * قراءة رابط منشور.
 *
 * ★ الرابطان المختلفان قد يكونان منشوراً واحداً.
 *
 *   `twitter.com/x/status/1?s=20` و`x.com/x/status/1` منشورٌ واحد بنصّين،
 *   فالمطابقة على النصّ تقول «غير موجود» عن منشورٍ في القاعدة، وتطلب
 *   استخراجاً مدفوعاً لما عندنا. فيُردّ الرابط إلى مفتاحٍ واحد: رمز المنصة
 *   ومعرّف المنشور. وهو المخزَّن في `posts.linkKey`.
 *
 * دالّة خالصة بلا شبكة: رابط المشاركة المختصر (`fb.watch`، `/share/`) لا
 * يحمل معرّف المنشور، فيُقال ذلك ولا يُخمَّن.
 */

export type LinkPlatform = 'facebook' | 'x' | 'instagram';

export interface PostLink {
  /** الرابط كما يُخزَّن — بلا معاملات تتبّع */
  url: string;
  key: string;
  platform: LinkPlatform | null;
  /** معرّف المنشور على المنصة */
  id: string | null;
  /** صاحب المنشور إن ظهر في الرابط */
  handle: string | null;
  /** رابطٌ مختصر لا يُعرف منشوره إلا بفتحه */
  opaque: boolean;
  /** هل هو رابط منشورٍ على منصة معروفة؟ */
  isPost: boolean;
}

export const LINK_PLATFORM_LABELS: Record<LinkPlatform, string> = {
  facebook: 'فيسبوك',
  x: 'إكس',
  instagram: 'إنستغرام',
};

const FACEBOOK_HOSTS = new Set(['facebook.com', 'm.facebook.com', 'web.facebook.com', 'mbasic.facebook.com', 'fb.com', 'ar-ar.facebook.com']);
const X_HOSTS = new Set(['x.com', 'twitter.com', 'mobile.twitter.com', 'mobile.x.com']);
const INSTAGRAM_HOSTS = new Set(['instagram.com', 'instagr.am', 'm.instagram.com']);

/** أوّل مقطعٍ في رابط فيسبوك ليس اسم صفحة دائماً */
const FACEBOOK_RESERVED = new Set([
  'permalink.php', 'story.php', 'photo.php', 'photo', 'watch', 'reel', 'share', 'groups', 'events', 'pages', 'profile.php', 'p', 'media', 'video.php', 'hashtag',
]);

const NUMERIC = /^\d{5,}$/;
const PFBID = /^pfbid[A-Za-z0-9]{10,}$/;
const facebookId = (value: string | null | undefined): string | null =>
  value && (NUMERIC.test(value) || PFBID.test(value)) ? value : null;

function parseUrl(raw: string): URL | null {
  const text = raw.trim();
  if (!text || text.length > 2048 || /\s/.test(text)) return null;
  // «www.facebook.com/…» بلا بروتوكول — كما تُنسخ من شريط العنوان أحياناً
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || !url.hostname.includes('.')) return null;
    return url;
  } catch {
    return null;
  }
}

/** معاملاتٌ لا تغيّر الصفحة — تُسقط فلا تفرّق بين رابطين لصفحةٍ واحدة */
const TRACKING = /^(utm_|fbclid|igsh|igshid|gclid|ref|s$|t$|mibextid|__|_rdr|locale|rdid|share_url)/i;

function genericUrl(url: URL, host: string): string {
  const params = [...url.searchParams.entries()]
    .filter(([key]) => !TRACKING.test(key))
    .sort(([a], [b]) => a.localeCompare(b));
  const query = params.length > 0 ? `?${new URLSearchParams(params).toString()}` : '';
  return `https://${host}${url.pathname.replace(/\/+$/, '')}${query}`;
}

export function parsePostLink(raw: string | null | undefined): PostLink | null {
  if (!raw) return null;
  const parsed = parseUrl(raw);
  if (!parsed) return null;

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const segments = parsed.pathname.split('/').filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
  const generic = genericUrl(parsed, host);
  const other = (platform: LinkPlatform | null, opaque = false): PostLink => ({
    url: generic, key: `url:${generic.slice('https://'.length)}`.slice(0, 500), platform, id: null, handle: null, opaque, isPost: false,
  });
  const post = (platform: LinkPlatform, prefix: string, id: string, handle: string | null, url: string): PostLink => ({
    url, key: `${prefix}:${id}`, platform, id, handle, opaque: false, isPost: true,
  });

  if (X_HOSTS.has(host)) {
    const at = segments.findIndex((part) => part === 'status' || part === 'statuses');
    const id = at >= 0 ? (segments[at + 1]?.match(/^\d{5,25}/)?.[0] ?? null) : null;
    if (!id) return other('x');
    const first = segments[0] ?? '';
    const handle = first !== 'i' && /^\w{1,20}$/.test(first) ? first : null;
    return post('x', 'x', id, handle, `https://x.com/${handle ?? 'i/web'}/status/${id}`);
  }

  if (INSTAGRAM_HOSTS.has(host)) {
    const at = segments.findIndex((part) => ['p', 'reel', 'reels', 'tv'].includes(part));
    const code = at >= 0 ? (segments[at + 1] ?? null) : null;
    if (!code || !/^[\w-]{5,40}$/.test(code)) return other('instagram');
    const handle = at === 1 && /^[\w.]{1,40}$/.test(segments[0] ?? '') ? segments[0]! : null;
    return post('instagram', 'ig', code, handle, `https://www.instagram.com/${segments[at] === 'p' ? 'p' : 'reel'}/${code}/`);
  }

  if (host === 'fb.watch' || (FACEBOOK_HOSTS.has(host) && segments[0] === 'share')) return other('facebook', true);

  if (FACEBOOK_HOSTS.has(host)) {
    const query = parsed.searchParams;
    const owner = query.get('id');
    const byQuery =
      facebookId(query.get('story_fbid')) ?? facebookId(query.get('fbid')) ?? facebookId(query.get('v'));
    const byPath = [...segments].reverse().map(facebookId).find(Boolean) ?? null;
    // `/61550000000000` وحدها صفحةٌ برقمها لا منشور
    const pathIsPost = segments.length > 1 && !['profile.php', 'pages', 'people', 'events'].includes(segments[0]!);
    const id = byQuery ?? (pathIsPost ? byPath : null);
    if (!id) return other('facebook');

    const first = segments[0] ?? '';
    const handle = !FACEBOOK_RESERVED.has(first) && !facebookId(first) ? first || null : owner;
    const params = [...query.entries()].filter(([key]) => ['story_fbid', 'fbid', 'v', 'id'].includes(key));
    const suffix = params.length > 0 ? `?${new URLSearchParams(params).toString()}` : '';
    return post('facebook', 'fb', id, handle, `https://www.facebook.com${parsed.pathname.replace(/\/+$/, '')}${suffix}`);
  }

  return other(null);
}

/** المفتاح المخزَّن على المنشور — يُملأ لكلّ منشورٍ له رابط */
export function linkKeyOf(url: string | null | undefined): string | null {
  return parsePostLink(url)?.key ?? null;
}

/** معرّف الحساب من رابطه، بصيغةٍ تُقارَن: بلا @ ولا حالة أحرف */
export function handleKey(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/^@/, '').toLowerCase();
}

/** المعرّفات التي يُعرف بها حساب: اسم المستخدم، وأوّل مقطعٍ في رابطه، ورقمه */
export function accountHandles(account: { username: string | null; url: string }): string[] {
  const keys = new Set<string>();
  if (account.username) keys.add(handleKey(account.username));
  const parsed = parseUrl(account.url);
  if (parsed) {
    const segments = parsed.pathname.split('/').filter(Boolean);
    const first = segments[0];
    if (first && !FACEBOOK_RESERVED.has(first)) keys.add(handleKey(decodeURIComponentSafe(first)));
    // `/people/الاسم/6155…` و`profile.php?id=6155…`
    const last = segments.at(-1);
    if (last && NUMERIC.test(last)) keys.add(last);
    const id = parsed.searchParams.get('id');
    if (id) keys.add(handleKey(id));
  }
  keys.delete('');
  return [...keys];
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * يوم نشر تغريدةٍ من معرّفها — وقتُ الإنشاء في أعلى البتات.
 *
 * مشغّل إكس لا يجلب تغريدةً برابطها، فيُسحب يومها من حساب صاحبها. وبلا
 * هذا لا يُعرف أيّ يومٍ يُطلب.
 */
export function xPublishedAt(id: string): Date | null {
  if (!/^\d{15,25}$/.test(id)) return null;
  const time = Number((BigInt(id) >> 22n) + 1_288_834_974_657n);
  return Number.isFinite(time) ? new Date(time) : null;
}

export const MAX_LINKS_PER_BATCH = 200;

/** روابط نصٍّ ملصوق — سطراً سطراً أو بينها مسافات وفواصل */
export function splitLinks(text: string): string[] {
  return text
    .split(/[\s،]+|,(?=\s|https?:)/u)
    .map((part) => part.replace(/^[<("'«]+|[>)"'».,؛]+$/gu, '').trim())
    // ترقيم القوائم المنسوخة ونقاطها ليس رابطاً ولا خطأً يُعرض
    .filter((part) => part && !/^(?:\d{1,4}[-.)]?|[-•*–—]+)$/u.test(part));
}
