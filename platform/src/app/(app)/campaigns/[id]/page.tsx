import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CampaignDetailView } from '@/components/campaigns/campaign-detail';
import { getSession } from '@/lib/auth/session';
import { can, PERMISSIONS } from '@/lib/auth/rbac';

export const metadata: Metadata = { title: 'الحملة' };

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSession();
  if (!user || !can(user, PERMISSIONS.CAMPAIGNS_VIEW)) notFound();
  return <CampaignDetailView id={(await params).id} userId={user.id} />;
}
