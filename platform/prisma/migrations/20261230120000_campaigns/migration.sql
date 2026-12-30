-- الحملات الإعلامية — إضافة فقط.
-- لا يُحذف عمودٌ ولا صفّ، ولا يُعدَّل مخزَّن. و`posts` يكسب عمودين فارغين:
-- إضافتهما بلا إعادة كتابة للجدول، و`linkKey` يملؤه العامل على دفعات.

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('PLANNING', 'ACTIVE', 'COMPLETED');

-- CreateEnum
CREATE TYPE "CampaignAccountRole" AS ENUM ('OFFICIAL', 'PARTNER');

-- CreateEnum
CREATE TYPE "CampaignLinkStatus" AS ENUM ('APPROVED', 'PENDING', 'EXCLUDED');

-- CreateEnum
CREATE TYPE "CampaignLinkMethod" AS ENUM ('AUTO', 'MANUAL', 'URL', 'EXCEL');

-- CreateEnum
CREATE TYPE "CampaignUrlStatus" AS ENUM ('NEEDS_ACCOUNT', 'NEEDS_APPROVAL', 'QUEUED', 'EXTRACTING', 'LINKED', 'NOT_FOUND', 'FAILED', 'REJECTED');

-- CreateEnum
CREATE TYPE "CampaignTaskStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'BLOCKED', 'DONE');

-- CreateEnum
CREATE TYPE "CampaignMaterialStatus" AS ENUM ('REQUIRED', 'IN_PROGRESS', 'READY', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "CampaignReportType" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY', 'FINAL', 'CUSTOM');

-- CreateEnum
CREATE TYPE "CampaignReportStatus" AS ENUM ('DRAFT', 'APPROVED');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'CAMPAIGN';

-- AlterTable
ALTER TABLE "extraction_runs" ADD COLUMN     "postUrls" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "linkKey" TEXT,
ADD COLUMN     "missingMetrics" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "campaigns" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "objectives" TEXT,
    "department" TEXT,
    "teams" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "CampaignStatus" NOT NULL DEFAULT 'PLANNING',
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "managerId" TEXT,
    "createdById" TEXT,
    "coverKey" TEXT,
    "lastMatchedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_covers" (
    "campaignId" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_covers_pkey" PRIMARY KEY ("campaignId")
);

-- CreateTable
CREATE TABLE "campaign_accounts" (
    "campaignId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "role" "CampaignAccountRole" NOT NULL DEFAULT 'OFFICIAL',

    CONSTRAINT "campaign_accounts_pkey" PRIMARY KEY ("campaignId","accountId")
);

-- CreateTable
CREATE TABLE "campaign_rules" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "allTerms" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "anyTerms" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hashtags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hashtagsAll" BOOLEAN NOT NULL DEFAULT false,
    "excludeTerms" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "autoApprove" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "campaign_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_posts" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "status" "CampaignLinkStatus" NOT NULL,
    "method" "CampaignLinkMethod" NOT NULL,
    "ruleId" TEXT,
    "reason" TEXT,
    "contentKey" TEXT NOT NULL,
    "materialId" TEXT,
    "linkedById" TEXT,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "campaign_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_urls" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "linkKey" TEXT NOT NULL,
    "platform" TEXT,
    "accountId" TEXT,
    "method" "CampaignLinkMethod" NOT NULL DEFAULT 'URL',
    "status" "CampaignUrlStatus" NOT NULL,
    "message" TEXT,
    "runId" TEXT,
    "postId" TEXT,
    "requestedById" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaign_urls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_kpis" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "unit" TEXT,
    "target" DOUBLE PRECISION NOT NULL,
    "manualValue" DOUBLE PRECISION,
    "manualSource" TEXT,
    "manualAt" TIMESTAMP(3),
    "manualById" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "campaign_kpis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_phases" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "startDate" DATE,
    "endDate" DATE,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_phases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_materials" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "phaseId" TEXT,
    "title" TEXT NOT NULL,
    "kind" TEXT,
    "status" "CampaignMaterialStatus" NOT NULL DEFAULT 'REQUIRED',
    "dueDate" DATE,
    "assigneeId" TEXT,
    "url" TEXT,
    "notes" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaign_materials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_tasks" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "phaseId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "CampaignTaskStatus" NOT NULL DEFAULT 'TODO',
    "startDate" DATE,
    "dueDate" DATE,
    "assigneeId" TEXT,
    "team" TEXT,
    "result" TEXT,
    "completedAt" TIMESTAMP(3),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaign_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_daily_metrics" (
    "campaignId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "posts" INTEGER NOT NULL,
    "likes" BIGINT NOT NULL,
    "comments" BIGINT NOT NULL,
    "shares" BIGINT NOT NULL,
    "saves" BIGINT NOT NULL,
    "views" BIGINT NOT NULL,
    "engagement" BIGINT NOT NULL,

    CONSTRAINT "campaign_daily_metrics_pkey" PRIMARY KEY ("campaignId","day")
);

-- CreateTable
CREATE TABLE "campaign_reports" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "type" "CampaignReportType" NOT NULL,
    "status" "CampaignReportStatus" NOT NULL DEFAULT 'DRAFT',
    "title" TEXT NOT NULL,
    "periodFrom" DATE NOT NULL,
    "periodTo" DATE NOT NULL,
    "filters" JSONB NOT NULL,
    "accountIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "snapshot" JSONB NOT NULL,
    "narrative" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),

    CONSTRAINT "campaign_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_report_schedules" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "type" "CampaignReportType" NOT NULL,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "hour" INTEGER NOT NULL DEFAULT 8,
    "weekday" INTEGER NOT NULL DEFAULT 0,
    "monthDay" INTEGER NOT NULL DEFAULT 1,
    "externalDelivery" BOOLEAN NOT NULL DEFAULT false,
    "nextRunAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaign_report_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "campaigns_name_key" ON "campaigns"("name");

-- CreateIndex
CREATE INDEX "campaigns_archivedAt_status_idx" ON "campaigns"("archivedAt", "status");

-- CreateIndex
CREATE INDEX "campaigns_startDate_endDate_idx" ON "campaigns"("startDate", "endDate");

-- CreateIndex
CREATE INDEX "campaign_accounts_accountId_idx" ON "campaign_accounts"("accountId");

-- CreateIndex
CREATE INDEX "campaign_rules_campaignId_idx" ON "campaign_rules"("campaignId");

-- CreateIndex
CREATE INDEX "campaign_posts_campaignId_status_idx" ON "campaign_posts"("campaignId", "status");

-- CreateIndex
CREATE INDEX "campaign_posts_postId_idx" ON "campaign_posts"("postId");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_posts_campaignId_postId_key" ON "campaign_posts"("campaignId", "postId");

-- CreateIndex
CREATE INDEX "campaign_urls_status_accountId_idx" ON "campaign_urls"("status", "accountId");

-- CreateIndex
CREATE INDEX "campaign_urls_runId_idx" ON "campaign_urls"("runId");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_urls_campaignId_linkKey_key" ON "campaign_urls"("campaignId", "linkKey");

-- CreateIndex
CREATE INDEX "campaign_kpis_campaignId_idx" ON "campaign_kpis"("campaignId");

-- CreateIndex
CREATE INDEX "campaign_phases_campaignId_idx" ON "campaign_phases"("campaignId");

-- CreateIndex
CREATE INDEX "campaign_materials_campaignId_idx" ON "campaign_materials"("campaignId");

-- CreateIndex
CREATE INDEX "campaign_tasks_campaignId_status_idx" ON "campaign_tasks"("campaignId", "status");

-- CreateIndex
CREATE INDEX "campaign_tasks_assigneeId_status_idx" ON "campaign_tasks"("assigneeId", "status");

-- CreateIndex
CREATE INDEX "campaign_reports_campaignId_createdAt_idx" ON "campaign_reports"("campaignId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "campaign_reports_seriesId_revision_key" ON "campaign_reports"("seriesId", "revision");

-- CreateIndex
CREATE INDEX "campaign_report_schedules_isEnabled_nextRunAt_idx" ON "campaign_report_schedules"("isEnabled", "nextRunAt");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_report_schedules_campaignId_type_key" ON "campaign_report_schedules"("campaignId", "type");

-- CreateIndex
CREATE INDEX "posts_linkKey_idx" ON "posts"("linkKey");

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_covers" ADD CONSTRAINT "campaign_covers_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_accounts" ADD CONSTRAINT "campaign_accounts_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_accounts" ADD CONSTRAINT "campaign_accounts_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_rules" ADD CONSTRAINT "campaign_rules_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_posts" ADD CONSTRAINT "campaign_posts_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_posts" ADD CONSTRAINT "campaign_posts_postId_fkey" FOREIGN KEY ("postId") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_posts" ADD CONSTRAINT "campaign_posts_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "campaign_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_posts" ADD CONSTRAINT "campaign_posts_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "campaign_materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_urls" ADD CONSTRAINT "campaign_urls_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_kpis" ADD CONSTRAINT "campaign_kpis_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_phases" ADD CONSTRAINT "campaign_phases_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_materials" ADD CONSTRAINT "campaign_materials_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_materials" ADD CONSTRAINT "campaign_materials_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "campaign_phases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_materials" ADD CONSTRAINT "campaign_materials_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_tasks" ADD CONSTRAINT "campaign_tasks_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_tasks" ADD CONSTRAINT "campaign_tasks_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "campaign_phases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_tasks" ADD CONSTRAINT "campaign_tasks_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_daily_metrics" ADD CONSTRAINT "campaign_daily_metrics_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_reports" ADD CONSTRAINT "campaign_reports_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_report_schedules" ADD CONSTRAINT "campaign_report_schedules_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "posts_searchText_trgm_idx" RENAME TO "posts_searchText_idx";


INSERT INTO "settings" ("key", "value", "category", "label", "description", "updatedAt")
VALUES (
  'campaigns.urlDailyCap',
  '50'::jsonb,
  'campaigns',
  'سقف روابط الحملات المستخرجة في اليوم',
  'كلّ رابطٍ غير موجود في المنصة سحبٌ مدفوع. هذا أقصى ما تُرسله الحملات كلّها إلى الاستخراج في اليوم بتوقيت دمشق. وصفرٌ يوقف الإرسال، ويبقى ربط الموجود متاحاً.',
  NOW()
)
ON CONFLICT ("key") DO NOTHING;

-- التقرير المعتمد ثابت.
--
-- الحارس في القاعدة لا في المسار وحده: لقطةٌ يُستشهد بها بعد شهر لا يجوز أن
-- تتغيّر بخطأ في شيفرةٍ تُكتب لاحقاً. والمراجعة صفٌّ جديد لا تعديل.
CREATE FUNCTION "campaign_report_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'APPROVED' AND (
    NEW."status" IS DISTINCT FROM OLD."status"
    OR NEW."snapshot" IS DISTINCT FROM OLD."snapshot"
    OR NEW."narrative" IS DISTINCT FROM OLD."narrative"
    OR NEW."filters" IS DISTINCT FROM OLD."filters"
    OR NEW."accountIds" IS DISTINCT FROM OLD."accountIds"
    OR NEW."title" IS DISTINCT FROM OLD."title"
    OR NEW."type" IS DISTINCT FROM OLD."type"
    OR NEW."periodFrom" IS DISTINCT FROM OLD."periodFrom"
    OR NEW."periodTo" IS DISTINCT FROM OLD."periodTo"
    OR NEW."seriesId" IS DISTINCT FROM OLD."seriesId"
    OR NEW."revision" IS DISTINCT FROM OLD."revision"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR NEW."approvedAt" IS DISTINCT FROM OLD."approvedAt"
  ) THEN
    RAISE EXCEPTION 'campaign report % is approved and frozen', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "campaign_reports_frozen" BEFORE UPDATE ON "campaign_reports"
  FOR EACH ROW EXECUTE FUNCTION "campaign_report_frozen"();
