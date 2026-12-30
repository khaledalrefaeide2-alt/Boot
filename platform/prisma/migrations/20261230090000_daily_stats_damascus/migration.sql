-- الإحصاءات اليومية بأيام دمشق بدل أيام غرينتش.
--
-- الجدولان مشتقّان من المنشورات، فيُعاد حسابهما هنا مرّةً واحدة وإلا بقي فيهما
-- تعريفان لليوم. ولا يُحذف صفّ: `followersCount` فيه عدد المتابعين كما كان
-- يوم كُتب، ولا سبيل إلى استعادته — فما خلا يومه من المنشورات يُصفَّر.
--
-- والحسابات والمنصات كما في `src/lib/stats.ts`. وسقف العدد حدّ العمود نفسه:
-- مجموعٌ يتجاوزه لا يجوز أن يوقف النشر.

UPDATE "daily_account_stats" SET
  "postsCount" = 0, "likes" = 0, "comments" = 0, "shares" = 0, "views" = 0, "saves" = 0,
  "engagementTotal" = 0, "engagementRate" = 0,
  "positiveCount" = 0, "neutralCount" = 0, "negativeCount" = 0, "unknownCount" = 0;

INSERT INTO "daily_account_stats" (
  "id", "accountId", "date", "postsCount", "likes", "comments", "shares", "views", "saves",
  "engagementTotal", "engagementRate", "followersCount",
  "positiveCount", "neutralCount", "negativeCount", "unknownCount", "updatedAt"
)
SELECT
  gen_random_uuid()::text, s."accountId", s."day", s."posts",
  LEAST(s."likes", 2147483647), LEAST(s."comments", 2147483647), LEAST(s."shares", 2147483647),
  LEAST(s."views", 2147483647), LEAST(s."saves", 2147483647), LEAST(s."engagement", 2147483647),
  CASE WHEN a."followersCount" > 0
    THEN ROUND(s."engagement"::numeric / s."posts" / a."followersCount" * 100, 4)
    ELSE ROUND(s."engagement"::numeric / s."posts", 2)
  END,
  a."followersCount",
  s."positive", s."neutral", s."negative", s."posts" - s."positive" - s."neutral" - s."negative",
  CURRENT_TIMESTAMP
FROM (
  SELECT
    "accountId",
    (("publishedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Damascus')::date AS "day",
    COUNT(*) AS "posts",
    SUM("likes") AS "likes", SUM("comments") AS "comments", SUM("shares") AS "shares",
    SUM("views") AS "views", SUM("saves") AS "saves", SUM("engagementTotal") AS "engagement",
    COUNT(*) FILTER (WHERE "sentiment" = 'POSITIVE') AS "positive",
    COUNT(*) FILTER (WHERE "sentiment" IN ('NEUTRAL', 'MIXED')) AS "neutral",
    COUNT(*) FILTER (WHERE "sentiment" = 'NEGATIVE') AS "negative"
  FROM "posts"
  WHERE "isHidden" = FALSE AND "publishedAt" IS NOT NULL
  GROUP BY 1, 2
) s
JOIN "accounts" a ON a."id" = s."accountId"
ON CONFLICT ("accountId", "date") DO UPDATE SET
  "postsCount" = EXCLUDED."postsCount", "likes" = EXCLUDED."likes", "comments" = EXCLUDED."comments",
  "shares" = EXCLUDED."shares", "views" = EXCLUDED."views", "saves" = EXCLUDED."saves",
  "engagementTotal" = EXCLUDED."engagementTotal", "engagementRate" = EXCLUDED."engagementRate",
  "positiveCount" = EXCLUDED."positiveCount", "neutralCount" = EXCLUDED."neutralCount",
  "negativeCount" = EXCLUDED."negativeCount", "unknownCount" = EXCLUDED."unknownCount",
  "updatedAt" = EXCLUDED."updatedAt";

UPDATE "daily_platform_stats" SET
  "postsCount" = 0, "accountsCount" = 0, "likes" = 0, "comments" = 0, "shares" = 0, "views" = 0,
  "saves" = 0, "engagementTotal" = 0, "engagementRate" = 0,
  "positiveCount" = 0, "neutralCount" = 0, "negativeCount" = 0, "unknownCount" = 0;

INSERT INTO "daily_platform_stats" (
  "id", "platformId", "date", "postsCount", "accountsCount", "likes", "comments", "shares", "views",
  "saves", "engagementTotal", "engagementRate",
  "positiveCount", "neutralCount", "negativeCount", "unknownCount", "updatedAt"
)
SELECT
  gen_random_uuid()::text, s."platformId", s."day", s."posts", s."accounts",
  LEAST(s."likes", 2147483647), LEAST(s."comments", 2147483647), LEAST(s."shares", 2147483647),
  LEAST(s."views", 2147483647), LEAST(s."saves", 2147483647), LEAST(s."engagement", 2147483647),
  ROUND(s."engagement"::numeric / s."posts", 2),
  s."positive", s."neutral", s."negative", s."posts" - s."positive" - s."neutral" - s."negative",
  CURRENT_TIMESTAMP
FROM (
  SELECT
    "platformId",
    (("publishedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Damascus')::date AS "day",
    COUNT(*) AS "posts", COUNT(DISTINCT "accountId") AS "accounts",
    SUM("likes") AS "likes", SUM("comments") AS "comments", SUM("shares") AS "shares",
    SUM("views") AS "views", SUM("saves") AS "saves", SUM("engagementTotal") AS "engagement",
    COUNT(*) FILTER (WHERE "sentiment" = 'POSITIVE') AS "positive",
    COUNT(*) FILTER (WHERE "sentiment" IN ('NEUTRAL', 'MIXED')) AS "neutral",
    COUNT(*) FILTER (WHERE "sentiment" = 'NEGATIVE') AS "negative"
  FROM "posts"
  WHERE "isHidden" = FALSE AND "publishedAt" IS NOT NULL
  GROUP BY 1, 2
) s
ON CONFLICT ("platformId", "date") DO UPDATE SET
  "postsCount" = EXCLUDED."postsCount", "accountsCount" = EXCLUDED."accountsCount",
  "likes" = EXCLUDED."likes", "comments" = EXCLUDED."comments", "shares" = EXCLUDED."shares",
  "views" = EXCLUDED."views", "saves" = EXCLUDED."saves",
  "engagementTotal" = EXCLUDED."engagementTotal", "engagementRate" = EXCLUDED."engagementRate",
  "positiveCount" = EXCLUDED."positiveCount", "neutralCount" = EXCLUDED."neutralCount",
  "negativeCount" = EXCLUDED."negativeCount", "unknownCount" = EXCLUDED."unknownCount",
  "updatedAt" = EXCLUDED."updatedAt";
