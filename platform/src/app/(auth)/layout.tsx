import { Radar } from 'lucide-react';
import { ThemeToggle } from '@/components/theme-toggle';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-frame flex min-h-dvh flex-col bg-background">
      <header className="flex items-center justify-between px-4 py-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="brand-mark flex h-9 w-9 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Radar className="h-5 w-5" aria-hidden />
          </div>
          <div className="leading-tight">
            <p className="text-sm font-semibold text-foreground">منصة الرصد والتحليل</p>
            <p className="text-xs text-muted-foreground">نظام داخلي — الدخول للمخوّلين فقط</p>
          </div>
        </div>
        <ThemeToggle />
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-8">
        {/*
          الحاوية تتسع على الشاشة الكبيرة لتحمل عمودَي صفحة الدخول، وكل
          صفحة تضبط عرض محتواها بنفسها. صفحات الاستعادة تبقى ضيّقة لأن
          نموذجها الداخلي محدود بـ max-w-md.
        */}
        <div className="w-full max-w-md lg:max-w-5xl">{children}</div>
      </main>

      <footer className="px-4 py-5 text-center text-xs text-muted-foreground">
        <p>جميع محاولات الدخول تُسجَّل. الاستخدام مقصور على الغرض الرسمي المصرّح به.</p>
      </footer>
    </div>
  );
}
