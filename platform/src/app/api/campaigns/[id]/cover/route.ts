import { createHash } from 'node:crypto';
import type { NextRequest } from 'next/server';
import sharp from 'sharp';
import { prisma } from '@/lib/db';
import { errors, jsonError, jsonOk } from '@/lib/api';
import { audit, AUDIT_ACTIONS } from '@/lib/audit';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { readCampaign, writeCampaign, type CampaignParams } from '@/lib/campaigns/http';

const MAX_BYTES = 5 * 1024 * 1024;

export async function GET(_request: NextRequest, { params }: CampaignParams) {
  try {
    const { campaign } = await readCampaign(PERMISSIONS.CAMPAIGNS_VIEW, params);
    const cover = await prisma.campaignCover.findUnique({ where: { campaignId: campaign.id } });
    if (!cover) throw errors.notFound('لا غلاف لهذه الحملة');
    return new Response(new Uint8Array(cover.data), {
      headers: {
        'Content-Type': 'image/webp',
        'Content-Length': String(cover.data.byteLength),
        // الرابط يحمل بصمة الصورة، فتبديلها رابطٌ جديد
        'Cache-Control': 'private, max-age=86400',
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}

/**
 * رفع الغلاف. يُعاد ترميزه دائماً ولا يُحفظ كما وصل: ما يُقدَّم صورةٌ كتبناها
 * نحن، لا ملفٌّ يُسمّي نفسه صورة. وتسقط معه بيانات الموقع التي تكتبها الهواتف.
 */
export async function POST(request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign } = await writeCampaign(PERMISSIONS.CAMPAIGNS_MANAGE, params, { edit: true });
    const declared = Number(request.headers.get('content-length') ?? '');
    if (!Number.isFinite(declared) || declared <= 0) throw errors.badRequest('لم تصل أي صورة');
    if (declared > MAX_BYTES + 64 * 1024) throw errors.badRequest('حجم الصورة يتجاوز 5 ميغابايت');
    const file = (await request.formData().catch(() => null))?.get('file');
    if (!(file instanceof File) || file.size === 0) throw errors.badRequest('اختر صورة أولاً');
    if (file.size > MAX_BYTES) throw errors.badRequest('حجم الصورة يتجاوز 5 ميغابايت');

    const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 50_000_000 });
    const format = await image.metadata().then((meta) => meta.format, () => undefined);
    if (!format || !['jpeg', 'png', 'webp'].includes(format)) {
      throw errors.badRequest('الصورة غير مقروءة. المقبول: JPG وPNG وWebP');
    }
    const data = await image.rotate().resize({ width: 1600, height: 900, fit: 'cover', withoutEnlargement: true })
      .webp({ quality: 80 }).toBuffer().catch(() => { throw errors.badRequest('تعذّرت قراءة الصورة'); });
    const coverKey = createHash('sha256').update(data).digest('hex').slice(0, 16);
    const bytes = new Uint8Array(data);
    await prisma.$transaction([
      prisma.campaignCover.upsert({
        where: { campaignId: campaign.id }, create: { campaignId: campaign.id, data: bytes }, update: { data: bytes, createdAt: new Date() },
      }),
      prisma.campaign.update({ where: { id: campaign.id }, data: { coverKey } }),
    ]);
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_UPDATED, entityType: 'campaign', entityId: campaign.id, summary: `تغيير غلاف حملة «${campaign.name}»`,
    });
    return jsonOk({ coverKey });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(_request: NextRequest, { params }: CampaignParams) {
  try {
    const { actor, campaign } = await writeCampaign(PERMISSIONS.CAMPAIGNS_MANAGE, params, { edit: true });
    await prisma.$transaction([
      prisma.campaignCover.deleteMany({ where: { campaignId: campaign.id } }),
      prisma.campaign.update({ where: { id: campaign.id }, data: { coverKey: null } }),
    ]);
    await audit(actor, {
      action: AUDIT_ACTIONS.CAMPAIGN_UPDATED, entityType: 'campaign', entityId: campaign.id, summary: `إزالة غلاف حملة «${campaign.name}»`,
    });
    return jsonOk({ coverKey: null });
  } catch (error) {
    return jsonError(error);
  }
}
