import { useEffect, type RefObject } from 'react';

/**
 * إغلاق ما ينفتح من الشريط: بالنقر خارجه، وبـEscape، وبخروج التركيز منه.
 *
 * وEscape يعيد التركيز إلى الزرّ الذي فتحه (`aria-expanded="true"`): بدونه
 * يضيع موضع من يتنقّل بلوحة المفاتيح ويبدأ من أول الصفحة.
 */
export function useDismiss(root: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onOutside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const trigger = root.current?.querySelector<HTMLElement>('[aria-expanded="true"]');
      close();
      trigger?.focus();
    };
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [root, open, close]);
}
