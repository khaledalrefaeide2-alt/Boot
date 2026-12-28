'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, Menu, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { isActiveNav, type NavItem, type NavSection } from '@/lib/domain/navigation';
import { navIcon } from '@/lib/domain/nav-icons';
import { cn } from '@/lib/utils';
import { useDismiss } from './use-dismiss';

const FOCUS =
  'focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--surface),0_0_0_4px_var(--ring)]';

const topLink = (active: boolean) =>
  cn(
    'top-link relative inline-flex h-control items-center gap-1 rounded-control px-3 text-sm whitespace-nowrap',
    'transition-colors duration-150',
    FOCUS,
    active
      ? 'font-bold text-primary-text'
      : 'font-medium text-muted-foreground hover:bg-surface-2 hover:text-foreground',
  );

/**
 * صفحات المنصة في الشريط العلوي: المثبَّت رابط مباشر، وكل قسم قائمة منسدلة.
 *
 * ★ القسم الذي لا يرى منه المستخدم إلا صفحة واحدة يصير رابطاً إليها.
 *
 *   الصلاحيات تُقصّر الأقسام: المستخدم العادي يرى من «المصادر» «المنصات»
 *   وحدها. وقائمة تُفتح على خيار واحد نقرة ضائعة.
 *
 * ★ وهي أزرار تكشف روابط، لا `role="menu"`.
 *
 *   ذاك لقوائم الأوامر، ويَعِد قارئ الشاشة بتنقّلٍ بالأسهم. وهذه روابط
 *   صفحات: تُقرأ روابط، وتُفتح في لسان جديد، ويمرّ عليها Tab بترتيبها.
 */
export function TopNav({ sections }: { sections: NavSection[] }) {
  const pathname = usePathname();
  const root = useRef<HTMLElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  const close = useCallback(() => setOpen(null), []);

  useEffect(close, [close, pathname]);
  useDismiss(root, open !== null, close);

  return (
    <nav ref={root} aria-label="التنقل الرئيسي" className="max-lg:hidden">
      <ul className="flex items-center gap-0.5">
        {sections.flatMap((section) => {
          if (section.pinned || section.items.length === 1) {
            return section.items.map((item) => {
              const active = isActiveNav(pathname, item);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    data-active={active}
                    className={topLink(active)}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            });
          }

          const expanded = open === section.title;
          const active = section.items.some((item) => isActiveNav(pathname, item));
          return (
            <li key={section.title} className="relative">
              <button
                type="button"
                aria-expanded={expanded}
                data-active={active}
                onClick={() => setOpen(expanded ? null : section.title)}
                // قائمة مفتوحة ومرّ المؤشر على جارتها: تنتقل إليها بلا نقرة ثانية
                onPointerEnter={(event) => {
                  if (event.pointerType === 'mouse' && open) setOpen(section.title);
                }}
                className={cn(topLink(active), expanded && 'bg-surface-2 text-foreground')}
              >
                {section.title}
                <ChevronDown
                  className={cn('h-4 w-4 transition-transform duration-150', expanded && 'rotate-180')}
                  aria-hidden
                />
              </button>
              {expanded && (
                <ul className="enter-stagger absolute start-0 top-full z-20 mt-2 w-80 rounded-card border border-border bg-surface p-1.5 shadow-elev-3">
                  {section.items.map((item) => (
                    <li key={item.href}>
                      <MenuLink item={item} active={isActiveNav(pathname, item)} onNavigate={close} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** رابط داخل قائمة: أيقونة، واسم، وسطر يقول ما في الصفحة */
function MenuLink({
  item,
  active,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  onNavigate: () => void;
}) {
  const Icon = navIcon(item.icon);
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex min-h-11 items-center gap-3 rounded-control p-2 transition-colors duration-150',
        FOCUS,
        active ? 'bg-brand-50' : 'hover:bg-surface-2',
      )}
    >
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-control',
          active ? 'bg-primary text-primary-foreground' : 'bg-surface-2 text-primary-text',
        )}
      >
        <Icon className="h-5 w-5" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-foreground">{item.label}</span>
        {item.hint && <span className="block text-xs text-muted-foreground">{item.hint}</span>}
      </span>
    </Link>
  );
}

/**
 * الصفحات على الشاشات الضيّقة: زرّ يُنزل لوحة من الشريط نفسه تملأ ما تحته.
 *
 * والأقسام كلها مفرودة فيها: المكان يتّسع، وقائمة داخل قائمة على الهاتف
 * تعني ثلاث لمسات للوصول إلى صفحة.
 */
export function MobileNav({
  sections,
  open,
  onOpenChange,
}: {
  sections: NavSection[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const pathname = usePathname();
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);

  useEffect(close, [close, pathname]);
  useDismiss(root, open, close);

  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia('(min-width: 1024px)');
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    wide.addEventListener('change', close);
    return () => {
      document.body.style.overflow = previousOverflow;
      wide.removeEventListener('change', close);
    };
  }, [open, close]);

  return (
    <div ref={root} className="lg:hidden">
      <Button
        variant="ghost"
        size="icon"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        aria-label={open ? 'إغلاق قائمة الصفحات' : 'فتح قائمة الصفحات'}
      >
        {open ? <X aria-hidden /> : <Menu aria-hidden />}
      </Button>
      {open && (
        <nav
          aria-label="التنقل الرئيسي"
          className="fixed inset-x-0 bottom-0 top-(--toolbar-height) overflow-y-auto overscroll-contain bg-surface px-4 pb-8"
        >
          {sections.map((section) => (
            <div key={section.title} className="border-b border-border py-4 last:border-0">
              <p className="nav-heading pb-2 text-xs font-semibold text-muted-foreground">
                {section.title}
              </p>
              <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {section.items.map((item) => {
                  const active = isActiveNav(pathname, item);
                  const Icon = navIcon(item.icon);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        onClick={close}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'flex h-full min-h-12 items-center gap-2.5 rounded-control px-3 py-2 text-sm transition-colors duration-150',
                          FOCUS,
                          active
                            ? 'bg-primary font-bold text-primary-foreground'
                            : 'bg-surface-2 font-medium text-foreground',
                        )}
                      >
                        <Icon className="h-5 w-5 shrink-0" aria-hidden />
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      )}
    </div>
  );
}
