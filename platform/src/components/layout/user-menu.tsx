'use client';

import { useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, LayoutDashboard, LogOut, Palette, Settings, User as UserIcon } from 'lucide-react';
import { ThemeToggle } from '@/components/theme-toggle';
import { Badge } from '@/components/ui/badge';
import { api } from '@/lib/api-client';
import { ROLE_LABELS } from '@/lib/auth/rbac';
import type { Role } from '@/generated/prisma';
import { cn } from '@/lib/utils';
import { useDismiss } from './use-dismiss';

export interface ShellUser {
  name: string;
  email: string;
  role: Role;
}

const ROW =
  'flex h-11 w-full items-center gap-2.5 rounded-control px-3 text-sm transition-colors ' +
  'focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--surface),0_0_0_4px_var(--ring)]';

/** قائمة الحساب: ما يخصّ المستخدم نفسه، ومنها ينتقل بين لوحتَي العرض والإدارة */
export function UserMenu({
  user,
  canAccessAdmin,
  isAdminArea,
}: {
  user: ShellUser;
  canAccessAdmin: boolean;
  isAdminArea: boolean;
}) {
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(root, open, close);

  async function onLogout() {
    setLoggingOut(true);
    try {
      await api.post('/api/auth/logout');
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  return (
    <div ref={root} className="relative ms-1">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="user-trigger flex h-control items-center gap-2.5 rounded-control px-2 text-start transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--surface),0_0_0_4px_var(--ring)]"
        aria-expanded={open}
        aria-label={`حساب ${user.name}`}
      >
        <span className="user-monogram flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-sm font-bold text-primary-soft-foreground">
          {user.name.trim().charAt(0).toUpperCase()}
        </span>
        <span className="hidden leading-tight xl:block">
          <span className="block max-w-36 truncate text-sm font-semibold text-foreground">{user.name}</span>
          <span className="block text-xs text-muted-foreground">{ROLE_LABELS[user.role]}</span>
        </span>
        <ChevronDown className="hidden h-4 w-4 text-muted-foreground sm:block" aria-hidden />
      </button>

      {open && (
        <div className="enter-stagger absolute end-0 top-full z-20 mt-2 w-72 rounded-card border border-border bg-surface p-1.5 shadow-elev-3">
          <div className="border-b border-border px-3 py-2.5">
            <p className="truncate text-sm font-semibold text-foreground">{user.name}</p>
            <p className="ltr truncate text-xs text-muted-foreground">{user.email}</p>
            <Badge tone="primary" size="sm" className="mt-2">
              {ROLE_LABELS[user.role]}
            </Badge>
          </div>

          <div className="py-1">
            <Link href="/profile" onClick={close} className={cn(ROW, 'text-foreground hover:bg-surface-2')}>
              <UserIcon className="h-5 w-5 text-muted-foreground" aria-hidden />
              الملف الشخصي
            </Link>
            {canAccessAdmin && (
              <Link
                href={isAdminArea ? '/' : '/admin'}
                onClick={close}
                className={cn(ROW, 'text-foreground hover:bg-surface-2')}
              >
                {isAdminArea ? (
                  <LayoutDashboard className="h-5 w-5 text-muted-foreground" aria-hidden />
                ) : (
                  <Settings className="h-5 w-5 text-muted-foreground" aria-hidden />
                )}
                {isAdminArea ? 'العودة إلى لوحة العرض' : 'لوحة الإدارة'}
              </Link>
            )}
            <div className="flex h-11 items-center gap-2.5 ps-3 text-sm text-foreground">
              <Palette className="h-5 w-5 text-muted-foreground" aria-hidden />
              المظهر
              <ThemeToggle className="ms-auto" />
            </div>
          </div>

          <div className="border-t border-border pt-1">
            <button
              type="button"
              onClick={onLogout}
              disabled={loggingOut}
              className={cn(ROW, 'text-danger hover:bg-danger-soft', loggingOut && 'opacity-60')}
            >
              <LogOut className="h-5 w-5" aria-hidden />
              {loggingOut ? 'جارٍ تسجيل الخروج…' : 'تسجيل الخروج'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
