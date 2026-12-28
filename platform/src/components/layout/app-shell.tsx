'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Bell, Radar } from 'lucide-react';
import { PageFinder } from './page-finder';
import { MobileNav, TopNav } from './top-nav';
import { UserMenu, type ShellUser } from './user-menu';
import { buttonVariants } from '@/components/ui/button-variants';
import type { NavSection } from '@/lib/domain/navigation';
import { PermissionsProvider } from '@/lib/auth/permissions-client';
import type { Permission } from '@/lib/auth/rbac';
import { cn } from '@/lib/utils';

export function AppShell({
  user,
  sections,
  appName,
  unreadCount,
  canAccessAdmin,
  isAdminArea,
  permissions,
  children,
}: {
  user: ShellUser;
  sections: NavSection[];
  appName: string;
  unreadCount: number;
  canAccessAdmin: boolean;
  isAdminArea: boolean;
  /** صلاحيات المستخدم — تُتاح لمكوّنات العميل لتُخفي ما لا يقود إلى شيء */
  permissions: Permission[];
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="app-frame relative flex min-h-dvh flex-col bg-background">
      <a
        href="#main-content"
        className="fixed start-4 top-3 z-[70] -translate-y-24 rounded-control bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:translate-y-0 no-print"
      >
        الانتقال إلى المحتوى
      </a>

      <header className="app-toolbar sticky top-0 z-30 flex h-(--toolbar-height) items-center gap-2 border-b border-border bg-surface px-3 sm:px-6 2xl:px-8 no-print">
        <MobileNav sections={sections} open={mobileOpen} onOpenChange={setMobileOpen} />

        {/*
          الاسم من الإعدادات لا نصٌّ ثابت، ويلتفّ سطرين ولا يُقصّ: «منصة رصد
          وتحليل…» تحذف منه ما يميّزه. وفي الإدارة يقول السطر الثاني أين أنت،
          فلا زرّ في الشريط يدلّ على ذلك بعد انتقاله إلى قائمة الحساب.
        */}
        <Link
          href={isAdminArea ? '/admin' : '/'}
          aria-label={isAdminArea ? `${appName} — لوحة الإدارة` : appName}
          className="flex shrink-0 items-center gap-3 rounded-control focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--surface),0_0_0_4px_var(--ring)] xl:me-3"
        >
          <span className="brand-mark flex h-10 w-10 shrink-0 items-center justify-center">
            <Radar aria-hidden />
          </span>
          <span className="hidden max-w-44 xl:block">
            <span className="line-clamp-2 text-xs font-bold leading-snug text-heading">{appName}</span>
            {isAdminArea && (
              <span className="block text-2xs font-semibold leading-snug text-accent">لوحة الإدارة</span>
            )}
          </span>
        </Link>

        <TopNav sections={sections} />
        <div className="min-w-0 flex-1" />

        <PageFinder sections={sections} />
        <Link
          href="/notifications"
          className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'relative')}
          aria-label={unreadCount > 0 ? `التنبيهات — ${unreadCount} غير مقروءة` : 'التنبيهات'}
        >
          <Bell aria-hidden />
          {unreadCount > 0 && (
            <span className="absolute -top-0.5 start-6 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-surface bg-danger px-1 text-2xs font-semibold leading-none text-danger-foreground">
              <span className="num">{unreadCount > 99 ? '99+' : unreadCount}</span>
            </span>
          )}
        </Link>
        <UserMenu user={user} canAccessAdmin={canAccessAdmin} isAdminArea={isAdminArea} />
      </header>

      {/* الحشوة 16px على الجوال و24px على سطح المكتب — كما في المواصفة */}
      <main
        id="main-content"
        tabIndex={-1}
        inert={mobileOpen || undefined}
        className="app-main min-w-0 flex-1 scroll-mt-20 px-3 py-5 outline-none sm:px-6 sm:py-7 2xl:px-8"
      >
        <PermissionsProvider permissions={permissions}>{children}</PermissionsProvider>
      </main>
    </div>
  );
}
