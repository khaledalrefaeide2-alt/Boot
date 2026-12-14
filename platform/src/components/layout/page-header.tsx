import { cn } from '@/lib/utils';
import { DamascusScene } from './damascus-scene';
import { PageIcon } from './page-icon';

export function PageHeader({
  title,
  description,
  eyebrow,
  leading,
  action,
  scenic = false,
  className,
}: {
  title: string;
  description?: string;
  eyebrow?: string;
  leading?: React.ReactNode;
  action?: React.ReactNode;
  /** Older callers may still pass hero. Only scenic opts into the skyline. */
  hero?: boolean;
  scenic?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('page-heading mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-4', scenic && 'page-scenic', className)}>
      {scenic && <DamascusScene />}
      <div className="heading-main flex min-w-0 items-center gap-4">
        {!scenic && (leading ?? <PageIcon />)}
        <div className="min-w-0 space-y-1">
          {(eyebrow || scenic) && (
            <p className="eyebrow">
              {scenic && (leading ?? <PageIcon />)}
              {eyebrow ?? 'الرصد الإعلامي'}
            </p>
          )}
          <h1 className="text-2xl font-bold leading-tight tracking-[-0.01em] text-heading sm:text-3xl">
            {title}
          </h1>
          {description && <p className="heading-description max-w-prose text-sm text-muted-foreground">{description}</p>}
        </div>
      </div>
      {action && (
        <div className="heading-actions flex flex-wrap items-center gap-2 no-print max-sm:w-full max-sm:[&>*]:flex-1">
          {action}
        </div>
      )}
    </div>
  );
}
