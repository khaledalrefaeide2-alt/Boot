/**
 * أدوات تحليل النص العربي — قواعد بسيطة كافية للنسخة الأولى،
 * ومصمّمة ليُستبدل جوهرها لاحقاً بالذكاء الاصطناعي دون تغيير الواجهات.
 */

/** تطبيع النص العربي: إزالة التشكيل والتطويل وتوحيد الألف والياء والهاء */
export function normalizeArabic(text: string): string {
  return text
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[ؤئ]/g, 'ء')
    .toLowerCase()
    .trim();
}

/**
 * ما يفصل كلمةً عن كلمة في البحث: ترقيمٌ ورموزٌ وإيموجي ومحارف خفيّة.
 *
 * ★ بلا هذا كانت الكلمة لا تُوجد إن لاصقها ترقيم.
 *
 *   المطابقة على الكلمة كاملةً بين مسافتين، و«الكهرباء.» في آخر الجملة
 *   كلمةٌ أخرى غير «الكهرباء» — وكذلك «(الكهرباء)» و«الكهرباء،». فكان
 *   البحث يُسقط كلّ منشورٍ وردت فيه الكلمة قبل فاصلة، ولا يقول ذلك.
 *   و`#وزارة_الكهرباء` كلمةٌ واحدة لا يجدها من بحث عن «وزارة الكهرباء».
 *
 * ★ ومحارفُ معدودة لا `\p{L}`.
 *
 *   القائمة نفسها في ترحيل `post_search_punctuation`. ونظيرُ `\p{L}` في
 *   Postgres هو `[:alnum:]`، ومعناه يتبع لغة القاعدة: على لغة `C` لا يعدّ
 *   العربية حروفاً، فيمحو عمود البحث كلّه.
 */
const SEPARATORS = String.raw`\u0001-\u002F\u003A-\u0040\u005B-\u0060\u007B-\u00A9\u00AB-\u00B4\u00B6-\u00B9\u00BB-\u00BF\u00D7\u00F7\u0600-\u060F\u061B-\u061F\u066A-\u066D\u06D4\u06DD\u06DE\u06E9\u2000-\u206F\u20A0-\u20CF\u2100-\u2BFF\u2E00-\u2E7F\u3000-\u3003\u3008-\u3020\u3030\uE000-\uF8FF\uFD3E\uFD3F\uFE00-\uFE6F\uFEFF-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65\uFFE0-\uFFFF\u{1F000}-\u{1FAFF}\u{E0000}-\u{E01EF}`;
const SEPARATOR_RUN = new RegExp(`[${SEPARATORS}]+`, 'gu');

/** كلمات النصّ الخام كما يراها البحث — للإبراز، فلا يختلف المبرَز عن المطابَق */
export const searchWords = (): RegExp => new RegExp(`[^${SEPARATORS}]+`, 'gu');

/**
 * تطبيع البحث — نظيرُ `normalizeArabic` وفوقه قاعدتان يحتاجهما البحث وحده.
 *
 *   ★ توحيد صور الأرقام. «٢٠٢٦» و«۲۰۲۶» و«2026» ثلاث صور لرقمٍ واحد،
 *     تتجاور في منشورات المنصّة الواحدة لأنّ لوحات المفاتيح تختلف. ومن
 *     بحث بإحداها يريد الثلاث، ومن يبحث عن «المرسوم ١٩» لا يعرف بأيّ
 *     صورة كتبها الناشر.
 *
 *   ★ وردّ الفواصل كلّها إلى مسافةٍ واحدة (انظر `SEPARATORS`). وعمود
 *     البحث يُجمع من أربعة حقول بعضها فارغ، فتتجاور المسافات — والحدّ
 *     «وزارة  الكهرباء» بمسافتين لا يطابق «وزارة الكهرباء» في `LIKE`.
 *
 * ★ ولا يُدمج في `normalizeArabic` مع تشابههما.
 *
 *   لأنّ ناتج تلك **مخزَّن**: `Entity.key` مفتاحٌ فريد يقوم عليه دمج
 *   الكيانات، و`Keyword.normalizedTerm` صفٌّ في القاعدة. فتوحيد الأرقام
 *   فيها يغيّر مفاتيح كيانات قائمة («الفرقة ٤» و«الفرقة 4» كيانٌ واحد
 *   بعد أن كانا اثنين) — وهو ترحيلٌ يواجه تصادماً في مفتاحٍ فريد، وعملٌ
 *   قائم بذاته لا يُدسّ في تحسين بحث. وناتجُ هذه لا يُدمج به شيء.
 *
 * ويُطبَّق على الطرفين معاً — عمودِ البحث وحدِّ البحث — فلا يلتقيان إلا
 * مطبَّعين.
 */
export function normalizeForSearch(text: string): string {
  return text
    .replace(/[\u0640\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[ؤئ]/g, 'ء')
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(SEPARATOR_RUN, ' ')
    .toLowerCase()
    .trim();
}

/*
 * ══════════ التجذير الخفيف ══════════
 *
 * ★ المطابقة كانت على جزءٍ من الكلمة لا على الكلمة.
 *
 *   `contains` تعني `LIKE '%حدّ%'`، فالحدّ يُطابق أيّ موضعٍ في أيّ
 *   كلمة. وقياسٌ على عشر حالات حقيقية أعطى **أربع مطابقاتٍ خاطئة**:
 *
 *     «علم»  تجد «المعلم»        «نار» تجد «الدينار»
 *     «شفى»  تجد «مستشفى»        «الة» تجد «حالة»
 *
 *   وفي منصّة رصد يعني ذلك أنّ البحث عن «نار» يُرجع كلّ منشورٍ فيه
 *   «دينار» — فيُقرأ العدد ارتفاعاً في موضوعٍ لم يُذكر.
 *
 * ★ والعلاج ليس مطابقة الكلمة كاملةً وحدها.
 *
 *   العربية تُلصق أدواتها بالكلمة: «الوزارة» و«بالوزارة» و«والوزارة»
 *   كلمةٌ واحدة بثلاث صور. فمطابقةُ الكلمة كاملةً تُصلح الدقّة وتُفسد
 *   الاسترجاع: من بحث عن «وزارة» لا يجد «الوزارة» — وهو أسوأ.
 *
 *   فيُجرَّد اللصيق من الطرفين — في النصّ وفي الحدّ معاً — ثمّ تُطابَق
 *   الكلمة كاملةً. فتجتمع الدقّة والاسترجاع.
 *
 * ★ وخفيفٌ لا جذريّ، عمداً.
 *
 *   التجذير الكامل يردّ «مكتبة» و«كاتب» و«مكتوب» إلى «كتب» — فيجمع ما
 *   لا يجمعه قارئ. والخفيف يُزيل أدوات النحو وحدها (ال، و، ب، ل، ات،
 *   ون، ين، ة) ويقف. وحدُّ الطول يمنعه من أن يأكل الكلمة: «بيت» لا
 *   تصير «يت»، و«حالة» لا تصير «حال».
 */

/** أقصر جذرٍ مقبول — ما دونه يُطابق كثيراً فلا يُصفّي شيئاً */
const MIN_STEM = 3;

/*
 * السوابق — وكلُّها تحوي «ال» أو «لل»، وهذا شرطٌ لا صدفة.
 *
 * ★ والسوابق المفردة (و، ف، ب، ك، ل) أُخرجت بعد أن كشفها القياس.
 *
 *   كانت في القائمة فأكلت أوائل كلماتٍ حقيقية: «وزارة» صارت «زارة»،
 *   و«الكهرباء» صارت «هرباء»، و«ولاية» صارت «ايه». وحدُّ الطول لا
 *   يحمي منها لأنّ الكلمات المقصودة أطول منه.
 *
 *   وثمنُ إخراجها أنّ «وكهرباء» (بلا «ال») لا تُجرَّد — وهي صورةٌ
 *   نادرة، بإزاء تشويهٍ يُصيب كلّ كلمةٍ تبدأ بواو أو باء.
 *
 *   أمّا هذه فآمنة: «والد» تُجرَّد إلى «د»، وحدُّ الطول يردّها فتبقى
 *   كما هي. وكذلك «بالغ» و«الف» و«الآن».
 */
const PREFIXES = ['وبال', 'فبال', 'وكال', 'وال', 'فال', 'بال', 'كال', 'ولل', 'لل', 'ال'];

/*
 * تمريرةٌ واحدة لا اثنتان.
 *
 * الثانية تأكل ما لا يُؤكل: «الالتزام» تصير «تزام». والسوابق المركّبة
 * أعلاه تُغني عنها — «وبالوزارة» تُجرَّد في تمريرة.
 */
const PREFIX_PASSES = 1;

/**
 * تجريد كلمةٍ واحدة.
 *
 * دالّة خالصة — تُفحص وحدها، ونظيرُها في SQL داخل ترحيل
 * `post_search_stems`، ويُقارَن الاثنان على قاعدة حقيقية.
 */
export function lightStem(token: string): string {
  let stem = token;

  for (let pass = 0; pass < PREFIX_PASSES; pass += 1) {
    const before = stem;
    for (const prefix of PREFIXES) {
      if (stem.startsWith(prefix) && stem.length - prefix.length >= MIN_STEM) {
        stem = stem.slice(prefix.length);
        break;
      }
    }
    if (stem === before) break;
  }

  /*
   * ★ اللواحق تُعاد حتى يثبت الناتج — وهذا شرطُ صحّةٍ لا ضبط.
   *
   *   المجذّر يجب أن يكون **ثابتاً**: `stem(stem(x)) = stem(x)`. وبلا
   *   ذلك يفترق النصّ عن الحدّ ولا يلتقيان أبداً.
   *
   *   وقد وقع ذلك فعلاً: «تقنيناً» تمرّ بقاعدة الألف فتصير «تقنين»
   *   وتقف — والحدّ «تقنين» يمرّ بقاعدة الجمع فيصير «تقن». فالنصّ
   *   يحمل «تقنين» والبحث يسأل عن «تقن»، ولا يجد شيئاً. كشفه فحصٌ
   *   على قاعدة حقيقية بعد أن مرّ على قياس الدقّة كلّه.
   *
   *   والتكرار يجعل الطريقين يلتقيان عند النقطة نفسها مهما كان
   *   المدخل. وثلاثُ مرّات تكفي: كلّ قاعدةٍ تُقصّر الكلمة، وحدُّ الطول
   *   يوقفها.
   */
  for (let pass = 0; pass < 3; pass += 1) {
    const before = stem;

    // جمعُ المذكّر والمؤنّث: «منشورات» ← «منشور»، «مسؤولون» ← «مسؤول»
    for (const suffix of ['ات', 'ون', 'ين']) {
      if (stem.endsWith(suffix) && stem.length - suffix.length >= MIN_STEM) {
        stem = stem.slice(0, -suffix.length);
        break;
      }
    }

    /*
     * ألفُ تنوين النصب — وهي صورة المنصوب في كلّ خبر عربي.
     *
     * «أصدر قراراً» و«أعلن تقنيناً» و«جديداً». والتشكيل يُزال في
     * التطبيع وتبقى الألف حرفاً، فمن بحث عن «قرار» لا يجد «قراراً».
     * وحدُّ الخمسة يحمي «هنا» و«دعا» و«هذا» من أن تُقصّ.
     */
    if (stem.endsWith('ا') && stem.length >= 5) stem = stem.slice(0, -1);

    /*
     * التاء المربوطة (هاءً بعد التطبيع) عند الخمسة فما فوق.
     *
     * فـ«وزارة» تصير «وزار» و«وزارات» تصير «وزار» — فتلتقيان. و«حالة»
     * تبقى لأنّ ما يبقى ثلاثة أحرف، ولو أُزيلت لصارت «حال» فطابقت
     * «الحال» وكلَّ ما ليس منها.
     */
    if (stem.endsWith('ه') && stem.length >= 5) stem = stem.slice(0, -1);

    if (stem === before) break;
  }

  return stem;
}

/** تجذير نصٍّ مطبَّع كلمةً كلمة */
export function stemText(normalized: string): string {
  if (!normalized) return '';
  return normalized.split(' ').filter(Boolean).map(lightStem).join(' ');
}

/**
 * الحدّ كما يُبحث به — مجذَّراً ومحاطاً بمسافتين.
 *
 * ★ والمسافتان هما ما يجعل المطابقة على الكلمة لا على جزءٍ منها.
 *
 *   عمود البحث محاطٌ بمسافة من الطرفين، وكلماتُه مفصولةٌ بمسافةٍ واحدة.
 *   فـ`LIKE '% نار %'` لا تُطابق «دينار» لأنّ ما قبل «نار» فيها ليس
 *   مسافة — وهذا هو الفرق كلّه.
 *
 *   والعبارة تعمل كما هي: « وزار كهرباء » تُطابَق في موضعها من النصّ.
 */
export function searchNeedle(term: string): string {
  const stemmed = stemText(normalizeForSearch(term));
  return stemmed ? ` ${stemmed} ` : '';
}

/**
 * النصّ الذي يُبحث فيه — مطبَّعاً مجذَّراً ومحاطاً بمسافتين.
 *
 * ★ موضعٌ واحد يُبحث فيه بدل خمسة.
 *
 *   كان الحدّ الواحد يُطابَق في خمسة حقول بـ`OR`: النصّ، واسم الكاتب،
 *   واسم الحساب، والهاشتاغ، والكلمة المكتشفة. وثمنُه أنّ مجموعةً من
 *   عشرة مرادفات تصير خمسين شرطاً، وثماني مجموعاتٍ أربعمئة.
 *
 *   وأربعةٌ منها تخصّ المنشور نفسه، فتُجمع في عمودٍ واحد يُكتب مرّةً
 *   عند الاستيراد. ويبقى اسم الحساب وحده شرطاً مستقلّاً — لأنه في
 *   جدولٍ آخر ويتغيّر باسم الحساب لا بالمنشور.
 */
export function buildSearchText(post: {
  text?: string | null;
  authorName?: string | null;
  hashtags?: string[] | null;
  detectedKeywords?: string[] | null;
}): string {
  const parts = [
    post.text ?? '',
    post.authorName ?? '',
    (post.hashtags ?? []).join(' '),
    (post.detectedKeywords ?? []).join(' '),
  ];
  const stemmed = stemText(normalizeForSearch(parts.join(' ')));
  if (!stemmed) return '';
  // سقفٌ على الطول: المنشور النادر الطويل جداً لا يحمل الفهرس وحده
  return ` ${stemmed} `.slice(0, 20_000);
}


/** استخراج الهاشتاغات — يدعم العربية والإنجليزية والأرقام والشرطة السفلية */
export function extractHashtags(text: string | null | undefined): string[] {
  if (!text) return [];
  const matches = text.match(/#[\p{L}\p{N}_]+/gu) ?? [];
  const unique = new Set(
    matches
      .map((tag) => tag.slice(1).trim())
      .filter((tag) => tag.length > 0 && tag.length <= 100),
  );
  return Array.from(unique).slice(0, 50);
}

/** استخراج المنشنات */
export function extractMentions(text: string | null | undefined): string[] {
  if (!text) return [];
  const matches = text.match(/@[\p{L}\p{N}_.]+/gu) ?? [];
  return Array.from(new Set(matches.map((m) => m.slice(1)))).slice(0, 50);
}

/** كشف لغة المنشور بشكل مبدئي حسب نسبة الحروف */
export function detectLanguage(text: string | null | undefined): string | null {
  if (!text) return null;
  const stripped = text.replace(/[#@]\S+/g, '').replace(/https?:\/\/\S+/g, '');
  const arabicChars = (stripped.match(/[؀-ۿ]/g) ?? []).length;
  const latinChars = (stripped.match(/[A-Za-z]/g) ?? []).length;
  const total = arabicChars + latinChars;
  if (total < 4) return null;
  if (arabicChars / total >= 0.5) return 'ar';
  if (latinChars / total >= 0.7) return 'en';
  return 'und';
}

/** كلمات الوقف العربية والإنجليزية — تُستبعد من إحصاء أكثر الكلمات تكراراً */
const STOP_WORDS = new Set(
  [
    'في','من','على','الى','إلى','عن','مع','هذا','هذه','ذلك','التي','الذي','ما','لا','قد','كل','بعد','قبل',
    'بين','عند','حتى','او','أو','ثم','كما','لكن','هو','هي','هم','نحن','انا','أنا','انت','أنت','كان','كانت',
    'يكون','تكون','ان','أن','إن','به','له','لها','بها','منه','منها','و','يا','ايضا','أيضا','حول','خلال',
    'the','and','for','with','that','this','from','have','has','was','were','are','you','your','our','its',
    'not','but','all','can','will','would','they','their','his','her','him','she','out','who','what','how',
  ].map(normalizeArabic),
);

/**
 * تقسيم النص إلى كلمات ذات معنى، مع الاحتفاظ بالكلمة كما وردت.
 *
 * `key` هو الشكل المطبَّع ويُستخدم للتجميع والمطابقة، و`surface` هو الشكل
 * الأصلي في النص ويُستخدم للعرض. الفصل بينهما ضروري: التطبيع يحوّل
 * «ة» إلى «ه» و«أ» إلى «ا» ليجمع صيغ الكلمة الواحدة، فلو عُرض الشكل
 * المطبَّع لرأى المستخدم كلمات عربية مكتوبة خطأ («ورشه» بدل «ورشة»).
 */
export function tokenizeWithSurface(
  text: string | null | undefined,
): { key: string; surface: string }[] {
  if (!text) return [];
  const cleaned = text
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[#@][\p{L}\p{N}_]+/gu, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ');

  return cleaned
    .split(/\s+/)
    .map((word) => ({ key: normalizeArabic(word), surface: word.trim() }))
    .filter(
      ({ key }) =>
        key.length >= 3 && key.length <= 40 && !STOP_WORDS.has(key) && !/^\d+$/.test(key),
    );
}

/** تقسيم النص إلى كلمات مطبَّعة — للمطابقة والإحصاء */
export function tokenize(text: string | null | undefined): string[] {
  return tokenizeWithSurface(text).map(({ key }) => key);
}

/**
 * أكثر الكلمات تكراراً في مجموعة نصوص.
 * التجميع على الشكل المطبَّع، والعرض بأكثر الأشكال الأصلية وروداً.
 */
export function topWords(texts: (string | null)[], limit = 40): { word: string; count: number }[] {
  const counts = new Map<string, number>();
  const surfaces = new Map<string, Map<string, number>>();

  for (const text of texts) {
    for (const { key, surface } of tokenizeWithSurface(text)) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      let forms = surfaces.get(key);
      if (!forms) {
        forms = new Map<string, number>();
        surfaces.set(key, forms);
      }
      forms.set(surface, (forms.get(surface) ?? 0) + 1);
    }
  }

  return Array.from(counts.entries())
    .map(([key, count]) => {
      let word = key;
      let best = 0;
      for (const [surface, times] of surfaces.get(key) ?? []) {
        if (times > best) {
          best = times;
          word = surface;
        }
      }
      return { word, count };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}
