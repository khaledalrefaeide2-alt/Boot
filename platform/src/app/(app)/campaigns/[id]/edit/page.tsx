import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CampaignForm } from '@/components/campaigns/campaign-form';
import { PageHeader } from '@/components/layout/page-header';
import { ApiError } from '@/lib/api';
import { getAccountScope } from '@/lib/auth/account-scope';
import { getSession } from '@/lib/auth/session';
import { can, PERMISSIONS } from '@/lib/auth/rbac';
import { requireCampaign } from '@/lib/campaigns/access';
import { getCampaignDetail } from '@/lib/campaigns/service';

export const metadata: Metadata = { title: 'تعديل الحملة' };

export default async function EditCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSession();
  if (!user || !can(user, PERMISSIONS.CAMPAIGNS_MANAGE)) notFound();
  const scope = await getAccountScope();
  const loaded = await requireCampaign((await params).id, scope, user.id).catch((error: unknown) => {
    if (error instanceof ApiError) return null;
    throw error;
  });
  if (!loaded) notFound();
  const campaign = await getCampaignDetail(loaded, scope);
  if (!campaign.editable) notFound();
  return (
    <>
      <PageHeader title="تعديل الحملة" description={campaign.name} />
      <CampaignForm campaign={campaign} />
    </>
  );
}
