'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpLeft, Search, X } from 'lucide-react';
import { navIcon } from '@/lib/domain/nav-icons';
import type { NavSection } from '@/lib/domain/navigation';

function normalize(text: string) {
  return text.trim().replace(/[\u064b-\u065f\u0640]/g, '').replace(/[إأآ]/g, 'ا').toLowerCase();
}

/** Only the server-filtered navigation for this workspace is searchable. */
export function PageFinder({ sections }: { sections: NavSection[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const needle = normalize(query);
  const matches = sections.flatMap(({ title, items }) =>
    items.filter(({ label }) => normalize(label + ' ' + title).includes(needle)),
  );

  function open() {
    dialog.current?.showModal();
    input.current?.focus();
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.shiftKey) return;
      if ((event.ctrlKey || event.metaKey) && event.code === 'KeyK') {
        if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
        event.preventDefault();
        open();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <button type="button" className="finder-trigger" aria-label="البحث في صفحات المنصة"
        aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" onClick={open}>
        <Search size={18} aria-hidden />
        <span>البحث في صفحات المنصة</span>
        <kbd dir="ltr">Ctrl K</kbd>
      </button>
      <dialog className="page-finder" ref={dialog} aria-label="البحث في صفحات المنصة"
        onClose={() => setQuery('')}
        onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
        <div>
          <div className="finder-input">
            <Search size={20} aria-hidden />
            <input ref={input} type="search" value={query} placeholder="ابحث عن صفحة…"
              aria-label="اسم الصفحة" onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Escape') {
                  event.preventDefault();
                  dialog.current?.close();
                } else if (event.key === 'Enter') {
                  dialog.current?.querySelector('a')?.click();
                }
              }} />
            <button type="button" aria-label="إغلاق البحث" onClick={() => dialog.current?.close()}>
              <X size={20} aria-hidden />
            </button>
          </div>
          <div className="finder-links">
            {matches.map(({ href, label, icon }) => {
              const Icon = navIcon(icon);
              return (
                <Link key={href} href={href} prefetch={false} onClick={() => dialog.current?.close()}>
                  <Icon size={18} aria-hidden />{label}<ArrowUpLeft size={16} aria-hidden />
                </Link>
              );
            })}
            {!matches.length && <p role="status">لم نعثر على صفحة بهذا الاسم.</p>}
          </div>
        </div>
      </dialog>
    </>
  );
}
