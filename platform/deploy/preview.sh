#!/usr/bin/env bash
# =============================================================================
# معاينة فرعٍ قبل نشره، على الخادم نفسه وبنسخةٍ من بيانات الموقع.
#
#   ./deploy/preview.sh up      تشغيل المعاينة
#   ./deploy/preview.sh down    إزالتها وإزالة نسخة البيانات
#
# الموقع الحيّ لا يُوقَف ولا تُكتب في قاعدته كلمة: تُقرأ منه نسخةٌ وحسب.
# ويُشغَّل من مجلّدٍ منفصل عن مجلّد الموقع — انظر docs/campaigns.md.
# =============================================================================
set -euo pipefail

cd "$(dirname "$0")/.."
SITE_DIR="${SITE_DIR:-/home/pm2/Boot/platform}"
ENV_FILE="$SITE_DIR/.env.production"
stop() { echo "✗ $1" >&2; exit 1; }

[ -f "$ENV_FILE" ] || stop "لا يوجد $ENV_FILE. حدّد مجلّد الموقع: SITE_DIR=/المسار ./deploy/preview.sh up"
[ "$(pwd -P)" != "$(cd "$SITE_DIR" && pwd -P)" ] || stop "هذا مجلّد الموقع الحيّ. شغّل المعاينة من مجلّدها"

SITE_MEDIA_VOLUME="$(docker inspect mm_app --format '{{range .Mounts}}{{if eq .Destination "/app/media"}}{{.Name}}{{end}}{{end}}' 2>/dev/null || true)"
[ -n "$SITE_MEDIA_VOLUME" ] || stop "حاوية الموقع mm_app غير موجودة. شغّل الموقع أولاً"
export SITE_MEDIA_VOLUME

dc() { docker compose -p boot-preview -f docker-compose.preview.yml --env-file "$ENV_FILE" "$@"; }
in_db() { dc exec -T postgres sh -c "$1"; }

case "${1:-}" in
  up)
    [ "$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)" -ge 2500 ] || stop "الذاكرة المتاحة أقلّ من 2.5 غيغابايت. البناء قد يبطئ الموقع"
    [ "$(df -Pm . | awk 'NR==2 {print $4}')" -ge 8000 ] || stop "المساحة المتاحة أقلّ من 8 غيغابايت"

    dc up -d --wait postgres redis
    if [ "$(in_db 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select to_regclass('"'public.users'"') is not null"')" != t ]; then
      echo "⏳ نسخ بيانات الموقع إلى المعاينة..."
      # معاملةٌ واحدة: نسخٌ انقطع في منتصفه لا يترك قاعدةً ناقصة
      docker exec mm_postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges' \
        | in_db 'psql -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 --single-transaction -f - > /dev/null'
    fi
    echo "⏳ بناء النسخة الجديدة وتشغيلها. تستغرق دقائق..."
    dc up -d --build --wait app
    echo
    echo "✓ المعاينة تعمل على الخادم في المنفذ 3200."
    echo "  افتح نفقاً من جهازك إلى المنفذ 3200، ثم افتح: http://localhost:3200"
    ;;
  down)
    dc down --volumes
    docker image rm mm-platform:preview > /dev/null 2>&1 || true
    echo "✓ أُزيلت المعاينة ونسخة بياناتها. الموقع لم يتغيّر."
    ;;
  *)
    stop "الاستعمال: ./deploy/preview.sh up | down"
    ;;
esac
