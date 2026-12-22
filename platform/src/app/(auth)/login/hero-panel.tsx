import { DamascusScene } from '@/components/layout/damascus-scene';

const CAPABILITIES = [
  {
    no: '01',
    title: 'رصد مستمر',
    body: 'استخراج مجدول من فيسبوك وإكس وإنستغرام، مع تتبّع حالة كل عملية ومهلتها وسقف عناصرها.',
  },
  {
    no: '02',
    title: 'استيراد وتطبيع',
    body: 'قراءة المنشورات وتوحيد حقولها على نموذج واحد، وبناء إحصاءات يومية لكل حساب.',
  },
  {
    no: '03',
    title: 'تصنيف وتحليل',
    body: 'مواضيع وكلمات مفتاحية ووسوم، وتحليل مشاعر، ومراجعة بشرية لما يحتاج قراراً.',
  },
  {
    no: '04',
    title: 'مقارنة ولوحات',
    body: 'لوحات محفوظة ومقارنات بين الحسابات والمنصات عبر الزمن بفلاتر قابلة للحفظ.',
  },
  {
    no: '05',
    title: 'تقارير وتصدير',
    body: 'قوالب تقارير جاهزة، وتصدير إلى Excel، وطباعة منسّقة إلى PDF.',
  },
  {
    no: '06',
    title: 'صلاحيات وتدقيق',
    body: 'نطاق بيانات محدّد لكل مستخدم، وسجل تدقيق كامل لكل عملية تغيير.',
  },
] as const;

export function HeroPanel() {
  return (
    <section className="login-scene dark relative hidden overflow-hidden rounded-modal bg-sidebar p-8 text-foreground lg:flex lg:flex-col"
      aria-labelledby="hero-title">
      <DamascusScene />
      <div className="relative">
        <h1 id="hero-title" className="display text-3xl">منصة رصد وتحليل المنصات الإعلامية</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          تابع منشورات الحسابات المرصودة، وقارن أداءها، وأعدّ تقاريرك من مكان واحد.
        </p>
        <ul className="mt-5 divide-y divide-border border-y border-border">
          {CAPABILITIES.map(({ no, title, body }) => (
            <li key={no}>
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center gap-3 py-3 outline-none transition-colors hover:text-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                  <span className="eyebrow eyebrow-latin w-6 shrink-0 text-primary-text">{no}</span>
                  <span className="flex-1 text-sm font-semibold text-foreground">{title}</span>
                  {/* علامة الفتح بـ CSS لا بأيقونة: خط واحد يدور 90 درجة */}
                  <span
                    className="h-2 w-2 shrink-0 rotate-45 border-b border-e border-subtle-foreground transition-transform duration-300 group-open:-rotate-[135deg]"
                    aria-hidden
                  />
                </summary>
                <p className="pb-4 pe-5 ps-9 text-xs leading-relaxed text-muted-foreground">
                  {body}
                </p>
              </details>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
