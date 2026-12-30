import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ReportEditor } from '@/components/campaigns/report-editor';
import { getSession } from '@/lib/auth/session';
import { can, PERMISSIONS } from '@/lib/auth/rbac';

export const metadata: Metadata = { title: 'تقرير الحملة' };

export default async function CampaignReportPage({ params }: { params: Promise<{ id: string; reportId: string }> }) {
  if (!can(await getSession(), PERMISSIONS.CAMPAIGNS_VIEW)) notFound();
  const { id, reportId } = await params;
  // نسخةٌ أخرى تقريرٌ آخر: المفتاح يمنع أن تبقى نصوصُ السابقة في محرّرها
  return <ReportEditor key={reportId} campaignId={id} reportId={reportId} />;
}
