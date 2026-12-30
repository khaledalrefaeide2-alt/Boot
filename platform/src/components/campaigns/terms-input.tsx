'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import { FieldWrapper } from '@/components/ui/field';

/** كلماتٌ متعدّدة في حقلٍ واحد: تُضاف بالفاصلة أو Enter، وباللصق دفعةً */
export function TermsInput({ label, hint, value, onChange, placeholder, prefix = '' }: {
  label: string;
  hint?: string;
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  prefix?: string;
}) {
  const [draft, setDraft] = useState('');
  const commit = (text: string) => {
    const added = text.split(/[,،\n]+/).map((term) => term.trim().replace(prefix ? /^#+/ : /^$/, '').trim()).filter((term) => term.length > 1);
    if (added.length > 0) onChange([...new Set([...value, ...added])]);
    setDraft('');
  };
  return (
    <FieldWrapper hint={hint}>
      <label className="block text-sm font-medium text-foreground">
        <span className="mb-1.5 block">{label}</span>
        <span className="flex min-h-control flex-wrap items-center gap-1.5 rounded-control border border-border-input bg-surface px-2 py-1.5 focus-within:border-primary focus-within:shadow-[0_0_0_1px_var(--primary),0_0_0_4px_var(--primary-soft)]">
          {value.map((term) => (
            <span key={term} className="inline-flex items-center gap-1 rounded-full bg-primary-soft py-1 pe-1 ps-2.5 text-xs font-semibold text-primary-soft-foreground">
              {prefix}{term}
              <button
                type="button" aria-label={`إزالة ${term}`} className="grid h-5 w-5 place-items-center rounded-full hover:bg-surface"
                onClick={(event) => { event.preventDefault(); onChange(value.filter((item) => item !== term)); }}
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            </span>
          ))}
          <input
            value={draft}
            onChange={(event) => (/[,،\n]/.test(event.target.value) ? commit(event.target.value) : setDraft(event.target.value))}
            onKeyDown={(event) => {
              if (event.key === 'Enter') { event.preventDefault(); commit(draft); }
              if (event.key === 'Backspace' && draft === '' && value.length > 0) onChange(value.slice(0, -1));
            }}
            onBlur={() => draft.trim() && commit(draft)}
            placeholder={value.length === 0 ? placeholder : undefined}
            className="h-7 min-w-28 flex-1 bg-transparent px-1 text-sm font-normal outline-none placeholder:text-subtle-foreground"
          />
        </span>
      </label>
    </FieldWrapper>
  );
}
