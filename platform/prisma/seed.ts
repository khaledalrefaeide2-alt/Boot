import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '../src/generated/prisma';
import { prismaPgOptions } from '../src/lib/db-ssl';

/**
 * البذرة الأولية — تُنشئ المالك الأول والمنصات الثلاث والتصنيفات والإعدادات.
 * آمنة للتشغيل المتكرر: لا تُكرّر أي سجل ولا تُعيد تعيين كلمة مرور موجودة.
 */
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL غير معرّف — انسخ .env.example إلى .env أولاً');
}

const prisma = new PrismaClient({ adapter: new PrismaPg(prismaPgOptions(connectionString)) });

const PLATFORMS = [
  {
    code: 'facebook',
    name: 'فيسبوك',
    icon: 'facebook',
    color: '#1877F2',
    sortOrder: 1,
    defaultActorId: 'apify~facebook-posts-scraper',
    defaultActorInput: {},
  },
  {
    code: 'x',
    name: 'إكس',
    icon: 'x',
    color: '#0F1419',
    sortOrder: 2,
    defaultActorId: 'apidojo~tweet-scraper',
    defaultActorInput: {},
  },
  {
    code: 'instagram',
    name: 'إنستغرام',
    icon: 'instagram',
    color: '#E4405F',
    sortOrder: 3,
    defaultActorId: 'apify~instagram-scraper',
    defaultActorInput: {},
  },
];

const TOPICS = [
  { code: 'general', name: 'عام', color: '#64748B', sortOrder: 1 },
  { code: 'news', name: 'أخبار', color: '#2563EB', sortOrder: 2 },
  { code: 'services', name: 'خدمات', color: '#0891B2', sortOrder: 3 },
  { code: 'announcements', name: 'إعلانات وبيانات', color: '#7C3AED', sortOrder: 4 },
  { code: 'events', name: 'فعاليات', color: '#C2410C', sortOrder: 5 },
  { code: 'complaints', name: 'شكاوى وملاحظات', color: '#DC2626', sortOrder: 6 },
];

/*
 * مجموعات الحسابات — تصنيف تنظيمي يعلو المنصة ولا يتبعها.
 *
 * «النخبة» ثلاث مجموعات لا واحدة، لأن التمييز المطلوب بين نخبة كل منصة
 * على حدة: مقارنة نخبة فيسبوك بنخبة إكس سؤالٌ قائم، ودمجهما في مجموعة
 * واحدة يُلغيه. وباقي المجموعات عابرة للمنصات بطبيعتها — وزارة لها حساب
 * على كل منصة، وتُقاس مجتمعةً.
 *
 * والرمز ثابت لا يتغيّر بإعادة التسمية: الفلاتر المحفوظة والروابط تُبنى
 * عليه، فتغيير الاسم العربي من الإدارة لا يكسر رابطاً محفوظاً.
 */
const ACCOUNT_GROUPS = [
  { code: 'owned', name: 'المنصات المملوكة', sortOrder: 1 },
  { code: 'elite-facebook', name: 'النخبة فيسبوك', sortOrder: 2 },
  { code: 'elite-twitter', name: 'النخبة تويتر', sortOrder: 3 },
  { code: 'elite-instagram', name: 'النخبة إنستغرام', sortOrder: 4 },
  { code: 'partners', name: 'المنصات المتعاونة', sortOrder: 5 },
  { code: 'ministries', name: 'وزارات', sortOrder: 6 },
  { code: 'governorates', name: 'محافظات', sortOrder: 7 },
  { code: 'activists', name: 'النشطاء', sortOrder: 8 },
  { code: 'elite-partners', name: 'النخبة المتعاونة', sortOrder: 9 },
];

const SETTINGS = [
  {
    key: 'app.name',
    value: 'منصة رصد وتحليل المنصات الإعلامية',
    category: 'general',
    label: 'اسم المنصة',
    description: 'يظهر في الترويسة وعناوين الصفحات والتقارير',
  },
  {
    key: 'app.organization',
    value: '',
    category: 'general',
    label: 'اسم الجهة',
    description: 'يظهر في ترويسة التقارير المطبوعة',
  },
  {
    key: 'data.retentionDays',
    value: 365,
    category: 'data',
    label: 'مدة الاحتفاظ بالبيانات (أيام)',
    description: 'للعلم فقط — لا يوجد حذف تلقائي في النسخة الأولى',
  },
  {
    key: 'extraction.defaultMaxItems',
    value: 100,
    category: 'extraction',
    label: 'العدد الافتراضي للمنشورات في كل تشغيل',
    description: 'يُمرَّر إلى النظام كسقف فوترة إلزامي',
  },
  {
    key: 'extraction.hourlyLimit',
    value: 0,
    category: 'extraction',
    label: 'سقف عمليات الاستخراج في الساعة للمستخدم',
    description: 'صفر يعني بلا سقف — التشغيل متاح حسب الحاجة. ارفع القيمة فوق الصفر لفرض حدّ.',
  },
  {
    key: 'campaigns.urlDailyCap',
    value: 50,
    category: 'campaigns',
    label: 'سقف روابط الحملات المستخرجة في اليوم',
    description: 'كلّ رابطٍ غير موجود في المنصة سحبٌ مدفوع. هذا أقصى ما تُرسله الحملات كلّها إلى الاستخراج في اليوم بتوقيت دمشق. وصفرٌ يوقف الإرسال، ويبقى ربط الموجود متاحاً.',
  },
  {
    key: 'extraction.excludeReplies',
    value: true,
    category: 'extraction',
    label: 'استبعاد الردود من استخراج إكس',
    description:
      'الردود محادثات لا مواقف تُحلَّل، واستبعادها من المصدر يوفّر حصة المزوّد. تنبيه: إكس يعدّ متابعة السلسلة ردّاً، فتسقط تتمّات السلاسل معها.',
  },
  {
    key: 'extraction.defaultWindowDays',
    value: 30,
    category: 'extraction',
    label: 'نافذة الاستخراج الافتراضية (أيام)',
    description: 'أقدم تاريخ منشور يُطلب من الـ Actor',
  },
  {
    key: 'analysis.auto',
    value: true,
    category: 'analysis',
    label: 'التصنيف التلقائي بالذكاء الاصطناعي',
    description:
      'يصنّف الذكاء الاصطناعي كل منشور جديد من تلقاء نفسه وفق سياسة التصنيف، بلا تشغيل يدوي. إطفاؤه يُبقي المنشورات «غير محسومة» حتى تُشغَّل جولة من شاشة التحليل الذكي.',
  },
  {
    key: 'analysis.startDate',
    value: '',
    category: 'analysis',
    label: 'تاريخ بدء التصنيف التلقائي',
    description:
      'لا تصنّف المكنسة ما استُخرج قبل هذا التاريخ (لحظة الاستيراد لا تاريخ النشر — فمنشورٌ قديم استُخرج بعده يدخل). والفراغ — وهو الافتراض — يعني بلا حدّ: كلّ منشورٍ مستخرَج يُصنَّف، والأحدث أوّلاً دائماً. الصيغة: YYYY-MM-DD.',
  },
  {
    key: 'analysis.autoBatch',
    value: 200,
    category: 'analysis',
    label: 'عدد المنشورات في الجولة التلقائية الواحدة',
    description:
      'كم منشوراً تصنّفه المكنسة في كل دورة. الأكبر أسرع في تصفية المتراكم، والأصغر أنعم على حدّ الطلبات لدى المزوّد.',
  },
  {
    key: 'analysis.dailyCap',
    value: 10_000,
    category: 'analysis',
    label: 'سقف ما يُصنَّف تلقائياً في اليوم',
    description:
      'حاجز كلفة: كل منشور استدعاءٌ مدفوع (نحو سنت واحد لكل عشرة منشورات). عند بلوغ السقف تتوقّف المكنسة حتى اليوم التالي، ويبقى التشغيل اليدوي متاحاً. وهو لا يحدّد ما يُصنَّف في اليوم العادي — ذاك عددُ ما يُستخرج — بل يحدّ سرعة تصفية المتراكم ويحرس من الإنفاق غير المقصود. صفر يعني بلا سقف.',
  },
  {
    key: 'assistant.agent',
    value: true,
    category: 'assistant',
    label: 'استعلام المساعد من القاعدة',
    description:
      'يمنح المساعد أدوات قراءة يستعلم بها بنفسه بأي مدى زمني وأي ترشيح، فيجيب عمّا يخرج عن نافذة الملخّص. الأدوات قراءةٌ فقط، ونطاق حسابات القارئ مفروضٌ عليها.',
  },
  {
    key: 'assistant.webSearch',
    value: true,
    category: 'assistant',
    label: 'البحث في الويب',
    description:
      'يمنح المساعد أداة بحث مدمجة فيجلب ما لا يملكه: خبرٌ وقع اليوم، أو سياق حدث خارج المنصة، أو مرجع تُبنى عليه توصية. وأرقام هذه المنصة تبقى من قاعدتها وحدها ولا يُستشار فيها الويب أبداً. والبحث يُكلّف فوق كلفة الرسالة.',
  },
  {
    key: 'assistant.autoIndex',
    value: true,
    category: 'assistant',
    label: 'الفهرسة الدلالية التلقائية',
    description:
      'يفهرس النظام كل منشور جديد ليستطيع المساعد الذكي قراءة نصّه. إطفاؤه يُبقي المساعد يرى الأرقام دون أن يقرأ نصوص المنشورات.',
  },
  {
    key: 'assistant.indexBatch',
    value: 100,
    category: 'assistant',
    label: 'عدد المنشورات في دورة الفهرسة الواحدة',
    description: 'تعمل المكنسة كل ثلاث دقائق. الأكبر أسرع في تصفية الأرشيف المتراكم.',
  },
  {
    key: 'assistant.indexDailyCap',
    value: 50000,
    category: 'assistant',
    label: 'سقف المقاطع المفهرسة في اليوم',
    description:
      'حاجز كلفة. نموذج التضمين أرخص بكثير من نموذج التصنيف، لذلك السقف أعلى. صفر يعني بلا سقف.',
  },
  {
    key: 'media.autoCache',
    value: true,
    category: 'data',
    label: 'حفظ صور المنشورات تلقائياً',
    description:
      'يجلب النظام صور المنشورات ويحفظها عندنا مصغّرةً، فتبقى بعد انتهاء صلاحية روابط المنصات. إطفاؤه يعني أرشيفاً تختفي صوره تدريجياً.',
  },
  {
    key: 'media.batch',
    value: 120,
    category: 'data',
    label: 'عدد الصور في دورة الحفظ الواحدة',
    description:
      'تعمل المكنسة كل أربع دقائق بأربعة طلبات متوازية. الأكبر أسرع في تصفية المتراكم، وأثقل على خوادم المنصات.',
  },
  {
    key: 'media.maxAttempts',
    value: 4,
    category: 'data',
    label: 'أقصى محاولات جلب الصورة الواحدة',
    description:
      'بعدها يُترك المنشور بلا صورة ولا يُعاد إليه. الرابط الذي ردّ بأنّه غير موجود أو منتهي الصلاحية يُستبعد من أوّل مرّة بلا انتظار هذا العدد.',
  },
  {
    key: 'stories.auto',
    value: true,
    category: 'assistant',
    label: 'تجميع الأحداث تلقائياً',
    description:
      'يجمع النظام المنشورات المتقاربة في حدث واحد اعتماداً على الفهرسة الدلالية الموجودة — بلا كلفة إضافية على المزوّد. إطفاؤه يُبقي المنشورات مفرّقة.',
  },
  {
    key: 'stories.batch',
    value: 200,
    category: 'assistant',
    label: 'عدد المنشورات في دورة التجميع الواحدة',
    description:
      'تعمل المكنسة كل عشر دقائق. الأكبر أسرع في تصفية الأرشيف المتراكم، وأثقل على الذاكرة في الدورة الواحدة.',
  },
  {
    key: 'stories.threshold',
    value: 0.72,
    category: 'assistant',
    label: 'عتبة التشابه لضمّ منشور إلى حدث',
    description:
      'بين ٠٫٥ و٠٫٩٥. الأعلى يجمع ما تطابق نصّه تقريباً فتكثر الأحداث الصغيرة، والأدنى يجمع المتباعد فيبتلع الحدثُ الواحد ما ليس منه. وتغييرها يؤثّر في التجميع القادم لا فيما جُمّع.',
  },
  {
    key: 'stories.windowDays',
    value: 3,
    category: 'assistant',
    label: 'نافذة الحدث بالأيام',
    description:
      'لا يُضمّ المنشور إلا إلى حدث جرى خلال هذا العدد من الأيام منه. بلا نافذة يصير «انقطاع الكهرباء» — وهو يتكرّر كل شهر بنصّ متقارب — حدثاً واحداً يمتدّ سنة.',
  },
  {
    key: 'alerts.highEngagementThreshold',
    value: 1000,
    category: 'alerts',
    label: 'حد التفاعل المرتفع',
    description: 'يُطلق تنبيهاً داخلياً عند تجاوز المنشور هذا المجموع',
  },
  {
    key: 'alerts.negativeSentimentRatio',
    value: 0.4,
    category: 'alerts',
    label: 'نسبة المشاعر السلبية المقلقة',
    description: 'يُطلق تنبيهاً عند تجاوز نسبة السلبي في عملية استخراج',
  },
];

async function seedOwner(): Promise<void> {
  const email = process.env.SEED_OWNER_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_OWNER_PASSWORD;
  const name = process.env.SEED_OWNER_NAME?.trim() || 'مالك المنصة';

  if (!email || !password) {
    console.log('⏭️  تخطّي إنشاء المالك — SEED_OWNER_EMAIL أو SEED_OWNER_PASSWORD غير معرّف');
    return;
  }
  if (password.length < 10) {
    throw new Error('SEED_OWNER_PASSWORD يجب ألا تقل عن 10 محارف');
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`>> Owner already exists: ${email} (password unchanged)`);
    console.log('   المالك موجود مسبقاً ولم تُغيَّر كلمة مروره.');
    console.log('');
    console.log('⚠️  SEED_OWNER_PASSWORD still set in the environment file — remove it.');
    console.log('   ما زالت SEED_OWNER_PASSWORD في ملف البيئة ولا حاجة إليها بعد اليوم.');
    console.log('   احذف قيمتها من .env.production: كلمة مرورٍ مكتوبةٌ نصّاً في ملفٍ على');
    console.log('   الخادم يقرؤها كلّ من قرأه، وهي غالباً كلمة المالك الحالية.');
    console.log('');
    console.log('   لتغييرها شغّل الأمر التالي وحده:');
    console.log('       npm run owner:reset -- "MyNewPassword123"');
    return;
  }

  await prisma.user.create({
    data: {
      email,
      name,
      passwordHash: await bcrypt.hash(password, 12),
      role: 'OWNER',
      status: 'ACTIVE',
      approvedAt: new Date(),
      jobTitle: 'مالك المنصة',
    },
  });
  console.log(`>> Owner account created: ${email}`);
  console.log('   أُنشئ حساب المالك — كلمة المرور هي SEED_OWNER_PASSWORD من ملف .env');
}

async function seedPlatforms(): Promise<void> {
  for (const platform of PLATFORMS) {
    await prisma.platform.upsert({
      where: { code: platform.code },
      // لا نستبدل إعدادات عدّلها المستخدم — نحدّث الاسم والترتيب فقط
      update: { name: platform.name, sortOrder: platform.sortOrder },
      create: platform,
    });
  }
  console.log(`✅ المنصات جاهزة: ${PLATFORMS.map((p) => p.name).join('، ')}`);
}

async function seedTopics(): Promise<void> {
  for (const topic of TOPICS) {
    await prisma.topic.upsert({
      where: { code: topic.code },
      update: { name: topic.name },
      create: topic,
    });
  }
  console.log(`✅ التصنيفات جاهزة (${TOPICS.length})`);
}

async function seedAccountGroups(): Promise<void> {
  for (const group of ACCOUNT_GROUPS) {
    await prisma.accountGroup.upsert({
      where: { code: group.code },
      // الاسم والترتيب يُحدَّثان، والحالة لا: من عطّل مجموعة من الإدارة
      // لا يريدها تعود مفعّلة مع كل نشر.
      update: { name: group.name, sortOrder: group.sortOrder },
      create: group,
    });
  }
  console.log(`✅ مجموعات الحسابات جاهزة (${ACCOUNT_GROUPS.length})`);
}

async function seedSettings(): Promise<void> {
  for (const setting of SETTINGS) {
    await prisma.setting.upsert({
      where: { key: setting.key },
      update: { label: setting.label, description: setting.description, category: setting.category },
      create: setting,
    });
  }
  console.log(`✅ الإعدادات جاهزة (${SETTINGS.length})`);
}

async function main(): Promise<void> {
  console.log('-- SEEDING / بدء تهيئة البيانات الأولية --\n');
  await seedPlatforms();
  await seedTopics();
  await seedAccountGroups();
  await seedSettings();
  await seedOwner();
  console.log('\n>> Seeding complete.');
  console.log('   شغّل الموقع بالأمر التالي وحده:');
  console.log('       npm run dev');
  console.log('   اكتملت التهيئة.');
}

main()
  .catch((error) => {
    console.error('❌ فشلت التهيئة:', error);
    process.exit(1);
  })
  .finally(() => {
    void prisma.$disconnect();
  });
