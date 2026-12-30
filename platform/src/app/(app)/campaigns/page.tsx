import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getSession } from '@/lib/auth/session';
import { can, PERMISSIONS } from '@/lib/auth/rbac';
import { CampaignsClient } from './campaigns-client';

export const metadata: Metadata = { title: 'الحملات الإعلامية' };

export default async function CampaignsPage() {
  const user = await getSession();
  // الحارس في الخادم لا في قائمة التنقّل: إخفاء الرابط يُخفي الباب ولا يُغلقه
  if (!can(user, PERMISSIONS.CAMPAIGNS_VIEW)) notFound();
  return <CampaignsClient canManage={can(user, PERMISSIONS.CAMPAIGNS_MANAGE)} />;
}
