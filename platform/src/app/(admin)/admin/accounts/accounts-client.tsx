'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock,
  FileSpreadsheet,
  FolderInput,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  UsersRound,
  X,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { RowActions } from '@/components/ui/row-actions';
import { Input, Select } from '@/components/ui/field';
import { Badge } from '@/components/ui/badge';
import { AccountAvatar } from '@/components/ui/avatar';
import { Table, TBody, TD, TH, THead, TR, TableWrapper } from '@/components/ui/table';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Pagination } from '@/components/ui/pagination';
import { ConfirmDialog } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';
import { api, ApiClientError, buildQuery } from '@/lib/api-client';
import {
  ACCOUNT_OWNERSHIP_LABELS,
  ACCOUNT_TYPE_LABELS,
  ENTITY_STATUS_LABELS,
  extractionIntervalLabel,
} from '@/lib/domain/constants';
import { arabicPlural, formatNumber, formatRelativeTime } from '@/lib/utils';
import { AccountFormModal, type AccountRow } from './account-form-modal';
import { AccountsImportModal } from './import-modal';
import { BulkRunModal, type RunTarget } from './bulk-run-modal';
import { BulkExtractionModal, type LimitTarget } from './bulk-extraction-modal';
import { BulkScheduleModal, type ScheduleTarget } from './bulk-schedule-modal';
import { AssignGroupModal } from './assign-group-modal';

/** ما تحتاجه الأفعال الجماعية الثلاثة عن الحساب المحدَّد */
type SelectedAccount = RunTarget & LimitTarget & ScheduleTarget;

interface AccountsResponse {
  accounts: AccountRow[];
  total: number;
  page: number;
  pageSize: number;
}

export function AccountsAdminClient({
  canRunExtraction,
  canManageAccounts,
}: {
  canRunExtraction: boolean;
  canManageAccounts: boolean;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [platformFilter, setPlatformFilter] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AccountRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AccountRow | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  /*
   * المحدَّد يحمل السقف مع بيانات التشغيل.
   *
   * ونافذة الضبط تعرض المدى الحالي قبل التغيير، فلو لم يُحمَل هنا
   * لاحتاجت طلباً ثانياً للقاعدة عن حسابات في يد المتصفّح أصلاً.
   */
  const [selected, setSelected] = useState<Map<string, SelectedAccount>>(
    new Map(),
  );
  /*
   * مرجع ثابت ما لم يتغيّر التحديد: النوافذ تضبط قيمها حين تتغيّر القائمة،
   * ومصفوفة جديدة مع كل تحديث للجدول تمحو ما اختاره المستخدم وهي مفتوحة.
   */
  const selectedList = useMemo(() => Array.from(selected.values()), [selected]);
  const [runTargets, setRunTargets] = useState<RunTarget[]>([]);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);

  /*
   * المجموعات تُجلب من نقطة خيارات الفلاتر المشتركة لا من نقطة خاصة:
   * نفس القائمة تُستعمل في شاشات الرصد، ومصدر واحد يعني أن إضافة مجموعة
   * تظهر في الاثنين معاً بلا تكرار منطق.
   */
  const groupsQuery = useQuery({
    queryKey: ['filter-options'],
    queryFn: () => api.get<{ groups: { id: string; name: string }[] }>('/api/filters/options'),
    staleTime: 5 * 60 * 1000,
  });
  const groups = groupsQuery.data?.groups ?? [];

  const platformsQuery = useQuery({
    queryKey: ['admin-platforms'],
    queryFn: () =>
      api.get<{ platforms: { id: string; name: string; defaultActorId: string | null }[] }>(
        '/api/platforms',
      ),
  });

  const query = useQuery({
    queryKey: ['admin-accounts', page, search, platformFilter, groupFilter, statusFilter],
    queryFn: () =>
      api.get<AccountsResponse>(
        buildQuery('/api/accounts', {
          page,
          pageSize: 25,
          q: search,
          platformId: platformFilter,
          groupId: groupFilter,
          status: statusFilter,
        }),
      ),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['admin-accounts'] });

  /*
   * التشغيل — فردياً كان أو جماعياً — يمرّ بنافذة الفلاتر نفسها.
   * كان هذا الزر يرسل معرّف الحساب وحده بلا نطاق زمني ولا عدد، فيرفضه
   * الخادم لأن التشغيل اليدوي يشترطهما. توحيد المسارين يمنع تكرار ذلك.
   */
  const toTarget = (account: AccountRow): SelectedAccount => ({
    id: account.id,
    name: account.name,
    platformCode: account.platform.code,
    platformName: account.platform.name,
    maxItemsPerRun: account.maxItemsPerRun,
    extractionIntervalMinutes: account.extractionIntervalMinutes,
    enabled: account.isActive && account.status === 'ACTIVE',
  });

  /*
   * التحديد نسخة من الصفوف لا مرجع إليها، فما حُفظ يُكتب فيها أيضاً.
   * وبدونه تُفتح النافذة ثانيةً على القيم القديمة كأن الحفظ لم يحدث.
   */
  const patchSelected = (patch: Partial<SelectedAccount>) =>
    setSelected(
      (current) => new Map(Array.from(current, ([id, target]) => [id, { ...target, ...patch }])),
    );

  const deleteMutation = useMutation({
    mutationFn: (account: AccountRow) =>
      api.delete<{ postsDeleted: number }>(`/api/accounts/${account.id}`),
    onSuccess: (data) => {
      toast.success('حُذف الحساب', `حُذف معه ${formatNumber(data.postsDeleted)} منشوراً`);
      setDeleteTarget(null);
      void invalidate();
    },
    onError: (error) => {
      toast.error('تعذّر الحذف', error instanceof ApiClientError ? error.message : undefined);
      setDeleteTarget(null);
    },
  });

  const data = query.data;
  const pageAccounts = data?.accounts ?? [];

  /*
   * عمود التحديد يظهر لمن يملك أيّ فعل جماعي، لا لمن يملك التشغيل وحده.
   *
   * كان مربوطاً بصلاحية التشغيل فقط، فلمّا صار الإسناد الجماعي فعلاً ثانياً
   * وجب فصل الاثنين: مدير الحسابات الذي لا يشغّل استخراجاً يحتاج التحديد،
   * ومن يشغّل ولا يدير لا يرى زرّ الإسناد. والزرّان مستقلّان في الشريط.
   */
  const canSelect = canRunExtraction || canManageAccounts;
  const someOnPageSelected = pageAccounts.some((account) => selected.has(account.id));
  const allOnPageSelected =
    pageAccounts.length > 0 && pageAccounts.every((account) => selected.has(account.id));

  /*
   * المحدَّد يُخزَّن كاملاً لا كمعرّفات: التحديد يبقى عبر الصفحات، ولو حفظنا
   * المعرّفات وحدها لما وجدنا بيانات حساب اختير في صفحة سابقة حين نبني
   * قائمة التشغيل، فيقول الشريط «حُدِّد ٥» ويُشغَّل اثنان بلا أن يظهر الفرق.
   */
  function toggleOne(account: AccountRow) {
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(account.id)) next.delete(account.id);
      else next.set(account.id, toTarget(account));
      return next;
    });
  }

  function togglePage() {
    setSelected((current) => {
      const next = new Map(current);
      for (const account of pageAccounts) {
        if (allOnPageSelected) next.delete(account.id);
        else next.set(account.id, toTarget(account));
      }
      return next;
    });
  }

  return (
    <>
      <PageHeader
        title="إدارة الحسابات"
        description="الحسابات والصفحات المرصودة وإعدادات استخراجها"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => setImportOpen(true)}>
              <FileSpreadsheet className="h-4 w-4" aria-hidden />
              استيراد من Excel
            </Button>
            <Button
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden />
              حساب جديد
            </Button>
          </div>
        }
      />

      <Card>
        <form
          className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(searchInput.trim());
            setPage(1);
          }}
        >
          <Input
            wrapperClassName="min-w-52 flex-1"
            label="بحث"
            placeholder="اسم الحساب أو الرابط"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          <Select
            wrapperClassName="w-44"
            label="المنصة"
            value={platformFilter}
            onChange={(event) => {
              setPlatformFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">كل المنصات</option>
            {platformsQuery.data?.platforms.map((platform) => (
              <option key={platform.id} value={platform.id}>
                {platform.name}
              </option>
            ))}
          </Select>
          <Select
            wrapperClassName="w-44"
            label="المجموعة"
            value={groupFilter}
            onChange={(event) => {
              setGroupFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">كل المجموعات</option>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </Select>
          <Select
            wrapperClassName="w-36"
            label="الحالة"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">كل الحالات</option>
            {Object.entries(ENTITY_STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="secondary">
            <Search className="h-4 w-4" aria-hidden />
            بحث
          </Button>
        </form>

        {canSelect && selected.size > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-b border-border bg-primary-soft px-4 py-2.5">
            <p className="flex-1 text-sm font-medium text-primary-soft-foreground">
              حُدِّد <span className="num font-bold">{selected.size}</span>{' '}
              {arabicPlural(selected.size, {
                one: 'حساب',
                two: 'حساب',
                few: 'حسابات',
                many: 'حساباً',
              })}
            </p>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Map())}>
              <X className="h-3.5 w-3.5" aria-hidden />
              إلغاء التحديد
            </Button>
            {canManageAccounts && (
              <Button size="sm" variant="secondary" onClick={() => setAssignOpen(true)}>
                <FolderInput className="h-3.5 w-3.5" aria-hidden />
                إسناد إلى مجموعة
              </Button>
            )}
            {canManageAccounts && (
              <Button size="sm" variant="secondary" onClick={() => setScheduleOpen(true)}>
                <CalendarClock className="h-3.5 w-3.5" aria-hidden />
                تلقائي أو يدوي
              </Button>
            )}
            {canManageAccounts && (
              <Button size="sm" variant="secondary" onClick={() => setLimitsOpen(true)}>
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
                سقف المنشورات
              </Button>
            )}
            {canRunExtraction && (
              <Button size="sm" onClick={() => setRunTargets(selectedList)}>
                <Play className="h-3.5 w-3.5" aria-hidden />
                استخراج جماعي
              </Button>
            )}
          </div>
        )}

        {query.isPending ? (
          <SkeletonRows rows={6} />
        ) : query.isError ? (
          <ErrorState
            description={query.error instanceof ApiClientError ? query.error.message : undefined}
            action={
              <Button variant="secondary" onClick={() => query.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        ) : !data || data.accounts.length === 0 ? (
          <EmptyState
            icon={UsersRound}
            title="لا توجد حسابات"
            description="أضف الحسابات والصفحات التي تريد رصدها"
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                إضافة حساب
              </Button>
            }
          />
        ) : (
          <>
            <TableWrapper>
              <Table>
                <THead>
                  <TR>
                    {canSelect && (
                      <TH className="w-10">
                        <input
                          type="checkbox"
                          className="h-4 w-4 cursor-pointer accent-[var(--primary)]"
                          checked={allOnPageSelected}
                          ref={(node) => {
                            // حالة ثالثة بين المحدَّد والفارغ: بعض الصفحة لا كلها
                            if (node) node.indeterminate = someOnPageSelected && !allOnPageSelected;
                          }}
                          onChange={togglePage}
                          aria-label="تحديد كل الحسابات في هذه الصفحة"
                        />
                      </TH>
                    )}
                    <TH>الحساب</TH>
                    <TH>المنصة</TH>
                    <TH>المجموعة</TH>
                    <TH>النوع</TH>
                    <TH>الملكية</TH>
                    <TH>الحالة</TH>
                    <TH>السحب</TH>
                    <TH>المنشورات</TH>
                    <TH>آخر استخراج</TH>
                    <TH className="text-end">إجراءات</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.accounts.map((account) => (
                    <TR key={account.id}>
                      {canSelect && (
                        <TD>
                          <input
                            type="checkbox"
                            className="h-4 w-4 cursor-pointer accent-[var(--primary)]"
                            checked={selected.has(account.id)}
                            onChange={() => toggleOne(account)}
                            aria-label={`تحديد ${account.name}`}
                          />
                        </TD>
                      )}
                      <TD>
                        {/*
                          الصورة تسبق الاسم: مسحُ جدول من مئة حساب بالصور
                          أسرع منه بالأسماء — الشكل يُعرف قبل أن يُقرأ.
                        */}
                        <Link
                          href={`/accounts/${account.id}`}
                          className="flex min-w-0 max-w-72 items-center gap-2.5"
                        >
                          <AccountAvatar
                            name={account.name}
                            src={account.avatarUrl}
                            mediaKey={account.avatarKey}
                            size="sm"
                          />
                          <span className="min-w-0">
                            <span className="block truncate font-medium hover:text-primary-text">
                              {account.name}
                            </span>
                            <span className="ltr block truncate text-xs text-muted-foreground">
                              {account.url}
                            </span>
                          </span>
                        </Link>
                      </TD>
                      <TD className="text-xs">{account.platform.name}</TD>
                      <TD className="text-xs">
                        {account.group ? (
                          <Badge tone="info" size="sm">
                            {account.group.name}
                          </Badge>
                        ) : (
                          <span className="text-subtle-foreground">—</span>
                        )}
                      </TD>
                      <TD className="text-xs text-muted-foreground">
                        {ACCOUNT_TYPE_LABELS[account.type]}
                      </TD>
                      <TD className="text-xs text-muted-foreground">
                        {ACCOUNT_OWNERSHIP_LABELS[account.ownership]}
                      </TD>
                      <TD>
                        <Badge tone={account.isActive && account.status === 'ACTIVE' ? 'success' : 'neutral'}>
                          {account.isActive ? ENTITY_STATUS_LABELS[account.status] : 'معطّل'}
                        </Badge>
                      </TD>
                      <TD className="text-xs text-muted-foreground">
                        {account.extractionIntervalMinutes > 0 ? (
                          <span className="flex flex-col items-start gap-1 whitespace-nowrap">
                            <Badge tone="info" size="sm">
                              تلقائي
                            </Badge>
                            {extractionIntervalLabel(account.extractionIntervalMinutes)}
                          </span>
                        ) : (
                          'يدوي'
                        )}
                      </TD>
                      <TD className="num">{formatNumber(account._count.posts)}</TD>
                      <TD className="text-xs text-muted-foreground">
                        {account.lastExtractedAt ? formatRelativeTime(account.lastExtractedAt) : '—'}
                      </TD>
                      <TD>
                        <RowActions
                          actions={[
                            {
                              key: 'run',
                              label: 'استخراج',
                              icon: <Play aria-hidden />,
                              variant: 'tonal',
                              hidden: !canRunExtraction,
                              onSelect: () => setRunTargets([toTarget(account)]),
                            },
                            {
                              key: 'edit',
                              label: 'تعديل',
                              variant: 'secondary',
                              onSelect: () => {
                                setEditing(account);
                                setFormOpen(true);
                              },
                            },
                            {
                              key: 'delete',
                              label: 'حذف الحساب',
                              icon: <Trash2 aria-hidden />,
                              tone: 'danger',
                              onSelect: () => setDeleteTarget(account),
                            },
                          ]}
                        />
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrapper>
            <Pagination
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onPageChange={setPage}
            />
          </>
        )}
      </Card>

      <AccountFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        editing={editing}
        platforms={platformsQuery.data?.platforms ?? []}
        groups={groups}
        onSaved={() => {
          setFormOpen(false);
          void invalidate();
        }}
      />

      <BulkRunModal
        targets={runTargets}
        onClose={() => setRunTargets([])}
        onStarted={() => {
          setSelected(new Map());
          void invalidate();
        }}
      />

      <AssignGroupModal
        open={assignOpen}
        targets={Array.from(selected.values(), (target) => ({ id: target.id, name: target.name }))}
        groups={groups}
        onClose={() => setAssignOpen(false)}
        onAssigned={() => {
          // التحديد يُصفَّر بعد النقل: الحسابات قد تخرج من تصفية المجموعة
          // الحالية، فيبقى الشريط يعدّ صفوفاً لم تعد ظاهرة في الجدول.
          setSelected(new Map());
          void invalidate();
        }}
      />

      <BulkExtractionModal
        open={limitsOpen}
        targets={selectedList}
        onClose={() => setLimitsOpen(false)}
        onSaved={(maxItemsPerRun) => {
          /*
           * التحديد يبقى بعد الحفظ خلافاً لإسناد المجموعة.
           *
           * الحسابات لا تخرج من التصفية بتغيّر سقفها — تبقى في مكانها من
           * الجدول. وتصفيرُ التحديد هنا يُجبر من أراد تعديلاً ثانياً على
           * إعادة تحديد أربعين صفّاً من جديد.
           */
          patchSelected({ maxItemsPerRun });
          void invalidate();
        }}
      />

      <BulkScheduleModal
        open={scheduleOpen}
        targets={selectedList}
        onClose={() => setScheduleOpen(false)}
        onSaved={(extractionIntervalMinutes) => {
          patchSelected({ extractionIntervalMinutes });
          void invalidate();
        }}
      />

      <AccountsImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          setImportOpen(false);
          void invalidate();
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget)}
        title="حذف الحساب"
        message={`سيُحذف «${deleteTarget?.name ?? ''}» ومعه كل منشوراته المخزّنة (${formatNumber(deleteTarget?._count.posts ?? 0)} منشوراً). هذه العملية لا رجعة فيها — يمكنك تعطيل الحساب بدل حذفه.`}
        confirmLabel="حذف نهائي"
        loading={deleteMutation.isPending}
      />
    </>
  );
}
