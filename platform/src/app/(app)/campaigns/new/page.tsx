import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CampaignForm } from '@/components/campaigns/campaign-form';
import { PageHeader } from '@/components/layout/page-header';
import { getSession } from '@/lib/auth/session';
import { can, PERMISSIONS } from '@/lib/auth/rbac';

export const metadata: Metadata = { title: 'حملة جديدة' };

export default async function NewCampaignPage() {
  if (!can(await getSession(), PERMISSIONS.CAMPAIGNS_MANAGE)) notFound();
  return (
    <>
      <PageHeader title="حملة جديدة" description="بعد الحفظ تُفحص المنشورات الموجودة في فترة الحملة مباشرة." />
      <CampaignForm />
    </>
  );
}
