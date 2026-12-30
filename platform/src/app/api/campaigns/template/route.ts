import { attachmentHeaders, jsonError, requirePermission } from '@/lib/api';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { buildLinksTemplate } from '@/lib/campaigns/import';

/** قالب Excel لروابط المنشورات */
export async function GET() {
  try {
    await requirePermission(PERMISSIONS.CAMPAIGNS_LINK);
    const buffer = await buildLinksTemplate();
    return new Response(new Uint8Array(buffer), {
      headers: attachmentHeaders('قالب-روابط-الحملة.xlsx', 'campaign-links-template.xlsx', buffer.length),
    });
  } catch (error) {
    return jsonError(error);
  }
}
