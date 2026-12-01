#!/bin/bash
# ══════════════════════════════════════════════════════
# 🎭 Unified Mafia Platform — Deploy Script
#
# ⚠️ لماذا أُعيدت كتابته: النسخة السابقة كانت تطبع «Deployment Successful!»
#    دائماً — تنجح الرسالة ولو انهار الخادم. وكانت تبتلع أخطاء الترحيل بـ
#    `2>/dev/null || true` ثم تعلن «✅ Database columns verified»، فإخفاق
#    عمود واحد يمرّ صامتاً ويظهر لاحقاً على شكل خطأ في وجه لاعب.
#
#    الآن: نسخة احتياطية قبل أي لمس · صور محفوظة للتراجع · الترحيل يُظهر
#    خطأه · بوّابة صحّة تُقرّر النجاح · وتراجع تلقائي عند الفشل.
# ══════════════════════════════════════════════════════

set -Eeuo pipefail

DB_USER="${DB_USER:-mafia_user}"
DB_NAME="${DB_NAME:-mafia_db}"
HEALTH_URL="${HEALTH_URL:-http://localhost:4000/api/health}"
HEALTH_TRIES="${HEALTH_TRIES:-30}"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP="$HOME/backup_deploy_${STAMP}.sql.gz"
PREV_SHA="$(git rev-parse --short HEAD)"
ROLLED_BACK=0

say()  { echo -e "$1"; }
fail() { echo -e "\n❌ $1" >&2; }

# ── التراجع: نُعيد الصور السابقة ثم نُعلن ما يلزم يدوياً ──
rollback() {
  [ "$ROLLED_BACK" = "1" ] && return 0
  ROLLED_BACK=1
  say ""
  say "🔙 التراجع — نُعيد تشغيل الصور السابقة…"
  local restored=0
  for svc in backend frontend; do
    if docker image inspect "mafia-prod-${svc}:rollback-${STAMP}" >/dev/null 2>&1; then
      docker tag "mafia-prod-${svc}:rollback-${STAMP}" "mafia-prod-${svc}:latest" && restored=1
    fi
  done
  if [ "$restored" = "1" ]; then
    # 🔴 نفسُ سبب الاستبدال أدناه: `--force-recreate` يمرّ باسمٍ وسيط فيصطدم.
    #    وهذا أخطر: أفشلَ التراجعَ مرّةً فبقيت الخلفيّةُ خارج الخدمة لحظاتٍ
    #    ولم يكن ما يُعيدها. طريقُ الخروج يجب أن يكون أمتنَ من طريق الدخول.
    docker compose stop backend frontend || true
    docker compose rm -f backend frontend || true
    docker compose up -d backend frontend || true
    say "   ✅ عادت الحاويات إلى صور ما قبل النشر"
  else
    say "   ⚠️ لا صور سابقة محفوظة — التراجع يدوي"
  fi
  say ""
  say "   الشيفرة ما زالت على الإصدار الجديد. للعودة إليه:"
  say "     git checkout ${PREV_SHA} && ./deploy.sh"
  say ""
  say "   ⚠️ إن كان الترحيل قد لمس البيانات، الاستعادة من النسخة:"
  say "     gunzip -c ${BACKUP} | docker exec -i mafia-prod-database-1 psql -U ${DB_USER} -d ${DB_NAME}"
}

trap 'fail "توقّف النشر عند السطر $LINENO"; rollback; exit 1' ERR

say "🎭 ══════════════════════════════════════════"
say "   Unified Mafia Platform — Deployment"
say "══════════════════════════════════════════════"

# ── 0.0 بوّابة اللعبة الجارية ──
# النشر يعيد تشغيل الخادم: مؤقّت خطوة الليل الآليّة يعيش في الذاكرة ويسقط،
# وحجوزات المقاعد تسقط، وكلّ متصفّح يبقى على حزمته القديمة حتى يُحدَّث.
# فلا نلمس ليلةً في منتصفها إلّا بقرارٍ صريح.
say ""
say "0️⃣  فحصُ الغرف الحيّة…"
LIVE_JSON="$(curl -fsS --max-time 8 "${HEALTH_URL%/api/health}/api/game/activities-with-rooms" 2>/dev/null || echo '')"
# ⚠️ pipefail مفعّل: grep بلا تطابق يُرجع 1 فيُسقط السكربت — كلّ أنبوبٍ هنا محصَّن
# grep -c يطبع 0 ويخرج بـ1 عند عدم التطابق: `|| true` تبتلع الحالة لا الناتج
LIVE_ROOMS="$( { printf '%s' "$LIVE_JSON" | grep -c '"roomCode"' || true; } 2>/dev/null | head -1 | tr -dc '0-9' )"
LIVE_ROOMS="${LIVE_ROOMS:-0}"
BUSY=0
UNKNOWN=0
if [ -n "$LIVE_JSON" ] && [ "${LIVE_ROOMS:-0}" -gt 0 ]; then
  # أيّ غرفةٍ ليست في اللوبي/نهاية اللعبة تُعدّ «جارية»
  for RC in $( { printf '%s' "$LIVE_JSON" | grep -o '"roomCode":"[^"]*"' | cut -d'"' -f4; } 2>/dev/null || true ); do
    # مفتاحُ الربط يخزّن كائناً {"roomId":"..."} لا نصّاً — يُستخرج الحقل لا تُنزع الاقتباسات
    RID="$( { docker exec mafia-prod-redis-1 redis-cli --raw GET "game:code:${RC}" 2>/dev/null | grep -o '"roomId":"[^"]*"' | cut -d'"' -f4; } 2>/dev/null || true )"
    PH=""
    if [ -n "$RID" ]; then
      PH="$( { docker exec mafia-prod-redis-1 redis-cli --raw GET "game:${RID}" 2>/dev/null | grep -o '"phase":"[^"]*"' | head -1 | cut -d'"' -f4; } 2>/dev/null || true )"
    fi
    say "   • غرفة ${RC} — الطور: ${PH:-غير معروف}"
    case "${PH:-}" in
      '') UNKNOWN=$((UNKNOWN+1)) ;;
      LOBBY|GAME_OVER) ;;
      *) BUSY=1 ;;
    esac
  done
fi
# قراءةٌ فاشلة لكلّ الأطوار تعني بوّابةً عمياء — تُقال بصوتٍ عالٍ لا تُبتلع
if [ "${UNKNOWN:-0}" -gt 0 ] && [ "$BUSY" = "0" ]; then
  say "   ⚠️ تعذّرت قراءة طور ${UNKNOWN} غرفة من Redis — البوّابة عمياء تجاهها"
  say "      تحقّق يدويّاً أنّ لا لعبة جارية قبل المتابعة."
fi
if [ "$BUSY" = "1" ] && [ "${FORCE_DEPLOY:-0}" != "1" ]; then
  fail "لعبةٌ جارية الآن — أُلغي النشر."
  say "   الانتظارُ حتى نهاية الليلة أأمن. للتجاوز عمداً:  FORCE_DEPLOY=1 ./deploy.sh"
  exit 1
fi
if [ "$BUSY" = "1" ]; then
  say "   ⚠️ تجاوزٌ صريح: النشر أثناء لعبةٍ جارية (FORCE_DEPLOY=1)"
else
  say "   ✅ لا لعبة في منتصفها"
fi

# ── 0. نسخة احتياطية — قبل كل شيء ──
say ""
say "0️⃣  نسخة احتياطية من قاعدة البيانات…"
if ! docker exec mafia-prod-database-1 pg_dump -U "$DB_USER" -d "$DB_NAME" | gzip > "$BACKUP"; then
  fail "فشل أخذ النسخة الاحتياطية — لا نشر بلا نسخة."
  rm -f "$BACKUP"; exit 1
fi
BACKUP_SIZE=$(stat -c%s "$BACKUP" 2>/dev/null || echo 0)
if [ "$BACKUP_SIZE" -lt 10000 ]; then
  fail "النسخة الاحتياطية صغيرة بشكل مريب (${BACKUP_SIZE} بايت) — غالباً pg_dump فشل صامتاً. أُلغي النشر."
  rm -f "$BACKUP"; exit 1
fi
say "   ✅ $(du -h "$BACKUP" | cut -f1) → $BACKUP"

# ── 1. الشيفرة ──
say ""
say "1️⃣  جلب آخر شيفرة…"
SELF_BEFORE="$(sha256sum "$0" | cut -d' ' -f1)"
git pull origin master
say "   من ${PREV_SHA} إلى $(git rev-parse --short HEAD)"

# ── 1ب. السكربتُ يُحدّث نفسه — فيجب أن يُعيد قراءتها ──
#
# 🔴 علّةٌ صامتة كلّفتنا ترحيلَين: bash يقرأ السكربت على دفعات، فحين يسحب
#    `git pull` نسخةً جديدة من deploy.sh تكون كتلةُ الترحيل (أسفل) قد قُرئت
#    من النسخة **القديمة**. فيُنفَّذ ترحيلُ الأمس، ويُعلن «✅ الترحيل تمّ»
#    بصدق — عن ترحيلٍ ليس فيه ما أُضيف. لا خطأ، ولا تحذير، ولا أثر.
#
#    ظهر مرّتين: جدولُ player_fixes لم يُنشأ، ثمّ قيدُه الفريد. وفي كلتيهما
#    كشفه سؤالٌ عابر لا السكربت، وطُبِّق الترحيل يدويّاً.
#
#    فإن تغيّر السكربت في السحب، تُستبدل العمليّة بنسخته الجديدة مرّةً واحدة.
#    الحارسُ يمنع الدوران، والنسخةُ الاحتياطيّة تتكرّر — ثمنٌ زهيد.
if [ "$SELF_BEFORE" != "$(sha256sum "$0" | cut -d' ' -f1)" ] && [ -z "${DEPLOY_REEXEC:-}" ]; then
  say ""
  say "   ♻️  سكربتُ النشر نفسه تغيّر — يُعاد تنفيذه بنسخته الجديدة"
  export DEPLOY_REEXEC=1
  exec bash "$0" "$@"
fi

# ── 2. البيئة ──
if [ ! -f .env ]; then
  fail "لا ملف .env — انسخ .env.production وعدّله ثم أعد التشغيل."
  exit 1
fi

# ── 3. حفظ الصور الحالية للتراجع ثم البناء ──
say ""
say "2️⃣  حفظ الصور الحالية ثم البناء (الحاويات القديمة ما زالت تعمل)…"
for svc in backend frontend; do
  docker image inspect "mafia-prod-${svc}:latest" >/dev/null 2>&1 \
    && docker tag "mafia-prod-${svc}:latest" "mafia-prod-${svc}:rollback-${STAMP}" \
    && say "   📌 mafia-prod-${svc}:rollback-${STAMP}"
done
docker compose build --no-cache backend frontend   # عامل الفقرات يُبنى لحاله (ثقيل): docker compose build fakarat-worker

# ── 4. الاستبدال ──
say ""
say "3️⃣  استبدال الحاويات…"

# 💾 حالةُ اللعبة كلّها في Redis، والحاوية بلا appendonly — تعتمد لقطاتٍ دوريّة.
#    حفظٌ متزامن قبل اللمس يغلق نافذةَ فقدان آخر الكتابات لو لم تُغلَق الحاوية بلطف.
if docker exec mafia-prod-redis-1 redis-cli SAVE >/dev/null 2>&1; then
  say "   💾 Redis حُفظ على القرص"
else
  say "   ⚠️ تعذّر حفظ Redis يدويّاً — نكمل (اللقطة الدوريّة قائمة)"
fi

# 🔁 إعادةُ فحصٍ قبل اللمس مباشرةً: البناء يستغرق دقائق، وقد تبدأ لعبةٌ خلاله.
#    الفحصُ الأوّل وحده لا يكفي — القرارُ يجب أن يُتّخذ بحالة اللحظة لا بحالة البداية.
RECHECK_BUSY=0
for RC in $( { printf '%s' "$LIVE_JSON" | grep -o '"roomCode":"[^"]*"' | cut -d'"' -f4; } 2>/dev/null || true ); do
  RID2="$( { docker exec mafia-prod-redis-1 redis-cli --raw GET "game:code:${RC}" 2>/dev/null | grep -o '"roomId":"[^"]*"' | cut -d'"' -f4; } 2>/dev/null || true )"
  if [ -z "$RID2" ]; then continue; fi
  PH2="$( { docker exec mafia-prod-redis-1 redis-cli --raw GET "game:${RID2}" 2>/dev/null | grep -o '"phase":"[^"]*"' | head -1 | cut -d'"' -f4; } 2>/dev/null || true )"
  case "${PH2:-}" in
    ''|LOBBY|GAME_OVER) ;;
    *) RECHECK_BUSY=1; say "   ⛔ غرفة ${RC} دخلت الطور ${PH2} أثناء البناء" ;;
  esac
done
if [ "$RECHECK_BUSY" = "1" ] && [ "${FORCE_DEPLOY:-0}" != "1" ]; then
  fail "بدأت لعبةٌ أثناء البناء — أُوقف قبل استبدال الحاويات (لم يُلمس شيء)."
  say "   الصورُ الجديدة جاهزة. أعد التشغيل بعد نهاية اللعبة."
  exit 1
fi

# 🎯 backend و frontend وحدهما. الأمرُ السابق كان يعيد إنشاء **كلّ** الحاويات
#    بما فيها قاعدة البيانات و Redis — إعادةُ إنشاءٍ لا داعي لها تُعرّض حالة
#    اللعبة لخطرٍ مجّانيّ في كلّ نشر. (مسارُ التراجع كان يفعل الصواب أصلاً.)
# 🧹 حاوياتٌ يتيمة: إعادةُ الإنشاء تُعيد تسمية القديمة إلى <hash>_<name> ثمّ
#    تحذفها. فإن تعثّر النشر بينهما بقي الاسمُ محجوزاً، وأفشل كلَّ نشرةٍ بعده
#    بـ«Conflict. The container name is already in use» — بل أفشل التراجعَ
#    نفسَه مرّةً، فكادت الخدمةُ تبقى ساقطة.
#
# 🔴 و`|| true` ليست زينة: تحت `pipefail` يخرج `grep -v` بالرمز ١ حين لا يبقى
#    شيءٌ بعد الترشيح — أي في الحالة الطبيعيّة تماماً: لا يتامى. فبدونها
#    يسقط النشرُ كلّما كان كلُّ شيءٍ سليماً. (وقعنا في هذا مرّتين في هذا
#    الملفّ: هنا وفي بوّابة الغرف الحيّة.)
for svc in backend frontend; do
  orphans="$(docker ps -a --filter "name=mafia-prod-${svc}" --format "{{.Names}}" \
    | grep -v "^mafia-prod-${svc}-1$" || true)"
  if [ -n "$orphans" ]; then
    while read -r orphan; do
      [ -n "$orphan" ] || continue
      say "   🧹 أُزيلت حاويةٌ يتيمة: ${orphan}"
      docker rm -f "$orphan" >/dev/null 2>&1 || true
    done <<< "$orphans"
  fi
done

# 🔴 لا `--force-recreate` هنا. آليّتُه أن يُعيد تسمية الحاوية الحاليّة إلى
#    `<id>_<name>` كخطوةٍ وسيطة ثمّ يحذفها. والتراجعُ يُعيد الحاويةَ نفسها
#    بمعرّفها نفسه — فيتولّد الاسمُ الوسيط نفسه في كلّ محاولة، ويصطدم ببقايا
#    المحاولة السابقة: «Conflict. The container name is already in use».
#    أفشل ثلاثَ نشرات، وأفشل التراجعَ مرّةً فكادت الخدمةُ تبقى ساقطة.
#    وتنظيفُ اليتامى قبله لا يكفي: الاسمُ يُحجز أثناء الأمر لا قبله.
#
#    الحذفُ الصريح ثمّ الإنشاء لا يمرّ باسمٍ وسيط إطلاقاً — فلا شيء يصطدم.
#    والتوقّفُ نفسُه: `--force-recreate` كان يوقف ويُنشئ أيضاً.
docker compose stop backend frontend
docker compose rm -f backend frontend
docker compose up -d backend frontend
docker compose up -d database redis

# ── 5. الترحيل — الخطأ يُظهَر لا يُبتلع ──
say ""
say "4️⃣  ترحيل قاعدة البيانات…"
sleep 5
MIGRATION_LOG="$(mktemp)"
if docker compose exec -T database psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 <<'SQL' >"$MIGRATION_LOG" 2>&1
ALTER TABLE players ADD COLUMN IF NOT EXISTS email VARCHAR(200);
-- 🎛️ قيمُ الليدر الافتراضيّة لتجهيز اللعبة — تتبع حسابه في كلّ الغرف (2026-11-09)
ALTER TABLE staff ADD COLUMN IF NOT EXISTS game_defaults JSONB;
ALTER TABLE players ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE players ADD COLUMN IF NOT EXISTS xp INTEGER DEFAULT 0;
ALTER TABLE players ADD COLUMN IF NOT EXISTS level INTEGER DEFAULT 1;
ALTER TABLE players ADD COLUMN IF NOT EXISTS rank_tier VARCHAR(20) DEFAULT 'INFORMANT';
ALTER TABLE players ADD COLUMN IF NOT EXISTS rank_rr INTEGER DEFAULT 0;
ALTER TABLE players ADD COLUMN IF NOT EXISTS total_deals INTEGER DEFAULT 0;
ALTER TABLE players ADD COLUMN IF NOT EXISTS successful_deals INTEGER DEFAULT 0;
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS rounds_survived INTEGER DEFAULT 0;
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS deal_initiated BOOLEAN DEFAULT false;
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS deal_success BOOLEAN;
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS ability_used BOOLEAN DEFAULT false;
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS ability_correct BOOLEAN;
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS xp_earned INTEGER DEFAULT 0;
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS rr_change INTEGER DEFAULT 0;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS player_id INTEGER;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'active';
ALTER TABLE activities ADD COLUMN IF NOT EXISTS max_capacity INTEGER DEFAULT 20;
ALTER TABLE activities ADD COLUMN IF NOT EXISTS difficulty VARCHAR(20) DEFAULT 'medium';
ALTER TABLE activities ADD COLUMN IF NOT EXISTS seat_assignments JSONB DEFAULT '[]';
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS remind_opt_in BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS remind_sent_at TIMESTAMP;
-- تعليمُ رسالةِ الواتساب اليدويّة — منفصلٌ عن remind_sent_at (تذكيرُ البوت الآليّ):
-- الأوّل «موظّفٌ راسل هذا الشخص»، والثاني «النظامُ ذكّره قبل ساعة». خلطُهما يُفقد المعنيين.
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS wa_sent_at TIMESTAMP;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS wa_sent_by VARCHAR(100) DEFAULT '';
-- 🔒 قفلُ حساب اللاعب — منعُ الدخول بقرارٍ إداريّ، منفصلٌ عن الحذف
ALTER TABLE players ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE players ADD COLUMN IF NOT EXISTS locked_at TIMESTAMP;
ALTER TABLE players ADD COLUMN IF NOT EXISTS locked_by INTEGER;
ALTER TABLE players ADD COLUMN IF NOT EXISTS locked_reason VARCHAR(200) DEFAULT '';
-- 🔒📍 محاولاتُ الدخول على الحسابات المقفولة — مصدرُ المحاولة وزمنُها
CREATE TABLE IF NOT EXISTS locked_login_attempts (
  id SERIAL PRIMARY KEY,
  player_id INTEGER NOT NULL,
  phone_tried VARCHAR(30) DEFAULT '',
  ip VARCHAR(60) DEFAULT '',
  user_agent VARCHAR(300) DEFAULT '',
  password_ok BOOLEAN NOT NULL DEFAULT false,
  at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_locked_attempts_player ON locked_login_attempts (player_id, at DESC);
-- 📍 نقطةُ الجهاز بنفس حقول player_last_fix
ALTER TABLE locked_login_attempts ADD COLUMN IF NOT EXISTS latitude NUMERIC(9,6);
ALTER TABLE locked_login_attempts ADD COLUMN IF NOT EXISTS longitude NUMERIC(9,6);
ALTER TABLE locked_login_attempts ADD COLUMN IF NOT EXISTS accuracy_m INTEGER;
ALTER TABLE locked_login_attempts ADD COLUMN IF NOT EXISTS is_mocked BOOLEAN DEFAULT false;
ALTER TABLE locked_login_attempts ADD COLUMN IF NOT EXISTS fix_source VARCHAR(10);
ALTER TABLE locked_login_attempts ADD COLUMN IF NOT EXISTS captured_at TIMESTAMP;

-- ══════════════════════════════════════════════════════
-- 📡 آخرُ تفاعلٍ للاعب — عمودان ثمّ تنظيفٌ ثمّ تعبئةٌ حذرة
-- ══════════════════════════════════════════════════════
ALTER TABLE players ADD COLUMN IF NOT EXISTS last_active_source VARCHAR(12);
ALTER TABLE players ADD COLUMN IF NOT EXISTS last_active_platform VARCHAR(10);

-- ① تنظيف: قيمةٌ تساوي لحظةَ إنشاء الحساب ليست نشاطاً بل أثرَ التسجيل.
--    قِيست ٣٤٧ قيمةً كذلك من ٧٥١ — ٤٦٪ من القاعدة تُقرأ نشاطاً وهي ليست كذلك.
--    تُصفَّر مرّةً واحدة، ولا تعود لأنّ مسارَ التسجيل لم يعد يكتبها.
UPDATE players SET last_active_at = NULL
WHERE last_active_at IS NOT NULL
  AND last_active_source IS NULL
  AND abs(EXTRACT(EPOCH FROM (last_active_at - created_at))) < 300;

-- ② تعبئةٌ رجعيّة من إشاراتٍ حقيقيّة — بشرط تجاوزِ اليوم الأوّل.
--    توكنٌ سُجّل لحظةَ الإنشاء ليس تفاعلاً (١٦ حالة)، وما وقع في اليوم الأوّل
--    يشوبه الشكّ (٨٧ حالة) — فيُستبعد كلُّه. والباقي يبقى NULL عمداً:
--    الفراغُ الصادقُ أنفعُ من تاريخٍ يُتّخذ عليه قرار.
UPDATE players p
SET last_active_at = s.best,
    last_active_source = 'backfill',
    last_active_platform = COALESCE(s.plat, 'app')
FROM (
  SELECT pl.id,
         GREATEST(
           COALESCE((SELECT max(t.updated_at) FROM player_fcm_tokens t
                     WHERE t.player_id = pl.id AND t.updated_at - pl.created_at > INTERVAL '1 day'), 'epoch'),
           COALESCE((SELECT max(f.updated_at) FROM player_last_fix f
                     WHERE f.player_id = pl.id AND f.updated_at - pl.created_at > INTERVAL '1 day'), 'epoch')
         ) AS best,
         (SELECT t2.platform FROM player_fcm_tokens t2
          WHERE t2.player_id = pl.id ORDER BY t2.updated_at DESC LIMIT 1) AS plat
  FROM players pl
) s
WHERE p.id = s.id
  AND s.best > 'epoch'::timestamp
  AND (p.last_active_at IS NULL OR s.best > p.last_active_at);

-- ③ تسميةُ الإرث: قيمٌ بقيت من كتابةِ الدخول القديمة قبل وجود عمود المصدر.
--    هي تواريخُ دخولٍ حقيقيّة (لم تُصفَّر في ① لأنّها لا تساوي لحظةَ الإنشاء)،
--    لكنّها بلا نسب. وتركُها كذلك يُفسد الحارس «لا قيمةَ بلا مصدر» — فيصير
--    ٢٤٥ صفّاً ضجيجاً دائماً في فحصٍ وُضع ليكشف مساراً يكتب من وراء الدالّة.
UPDATE players SET last_active_source = 'legacy_login'
WHERE last_active_at IS NOT NULL AND last_active_source IS NULL;
ALTER TABLE wa_bot_settings ADD COLUMN IF NOT EXISTS admin_only_tools JSONB DEFAULT '[]';
-- 📍 سياج الفعاليّة — النقطة على المكان، والقرار على الفعاليّة
ALTER TABLE locations  ADD COLUMN IF NOT EXISTS latitude NUMERIC(9,6);
ALTER TABLE locations  ADD COLUMN IF NOT EXISTS longitude NUMERIC(9,6);
ALTER TABLE locations  ADD COLUMN IF NOT EXISTS geofence_radius_m INTEGER NOT NULL DEFAULT 200;
ALTER TABLE locations  ADD COLUMN IF NOT EXISTS geofence_set_by INTEGER;
ALTER TABLE locations  ADD COLUMN IF NOT EXISTS geofence_set_at TIMESTAMP;
ALTER TABLE activities ADD COLUMN IF NOT EXISTS geofence_enabled BOOLEAN DEFAULT false;
ALTER TABLE activities ADD COLUMN IF NOT EXISTS geofence_radius_m INTEGER;
-- 🖐️ اختيار المقعد اليدويّ لكلّ فعاليّة (مطفأ افتراضاً)
ALTER TABLE activities ADD COLUMN IF NOT EXISTS manual_seat_selection BOOLEAN DEFAULT false;
-- 🏆 فوزُ اللاعب بعينه (يُختم عند نهاية المباراة) — المحايدُ المكرَّر يفوز بمقعده لا بدوره؛ null = مباراةٌ قديمة تُشتقّ
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS won BOOLEAN;
CREATE TABLE IF NOT EXISTS player_last_fix (
  player_id   INTEGER PRIMARY KEY,
  latitude    NUMERIC(9,6) NOT NULL,
  longitude   NUMERIC(9,6) NOT NULL,
  accuracy_m  INTEGER,
  is_mocked   BOOLEAN DEFAULT false,
  source      VARCHAR(10) DEFAULT 'web',
  captured_at TIMESTAMP NOT NULL,
  updated_at  TIMESTAMP DEFAULT NOW() NOT NULL
);
-- 🗺️ تاريخُ المواقع — صفٌّ لكلّ قراءةٍ تُقبل، بجانب player_last_fix لا بدلاً منه.
-- (الأخيرُ يبقى مؤشّراً سريعاً لـ«الآن»: تقرؤه البوّابةُ وخريطةُ الليدر والصفحة،
--  وتحويلُه إلى تاريخٍ كان سيجعل كلَّ قراءةٍ منها ORDER BY … LIMIT 1.)
CREATE TABLE IF NOT EXISTS player_fixes (
  id          SERIAL PRIMARY KEY,
  player_id   INTEGER NOT NULL,
  latitude    NUMERIC(9,6) NOT NULL,
  longitude   NUMERIC(9,6) NOT NULL,
  accuracy_m  INTEGER,
  is_mocked   BOOLEAN DEFAULT false,
  source      VARCHAR(10) DEFAULT 'web',
  captured_at TIMESTAMP NOT NULL,
  created_at  TIMESTAMP DEFAULT NOW() NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_player_fixes_player_time
  ON player_fixes (player_id, captured_at DESC);
-- 🔴 القراءةُ ثمّ الكتابة سباق: بوّابتان في اللحظة نفسها تقرآن «لا نقطةَ سابقة»
--    فتُدرجان كلتاهما. العتبةُ في الشيفرة لا تحمي من ذلك — القيدُ هنا يحمي.
--    زمنُ القراءة على الجهاز بدقّة المِلّي ثانية: قراءتان مختلفتان لجهازٍ واحد
--    في المِلّي ثانية نفسها لا وجود لهما.
DELETE FROM player_fixes a USING player_fixes b
  WHERE a.id > b.id AND a.player_id = b.player_id AND a.captured_at = b.captured_at;
CREATE UNIQUE INDEX IF NOT EXISTS ux_player_fixes_player_captured
  ON player_fixes (player_id, captured_at);
CREATE TABLE IF NOT EXISTS presence_checks (
  id          SERIAL PRIMARY KEY,
  player_id   INTEGER NOT NULL,
  activity_id INTEGER,
  gate        VARCHAR(12) NOT NULL,
  result      VARCHAR(24) NOT NULL,
  distance_m  INTEGER,
  accuracy_m  INTEGER,
  is_mocked   BOOLEAN DEFAULT false,
  enforced    BOOLEAN DEFAULT true,
  created_at  TIMESTAMP DEFAULT NOW() NOT NULL
);
CREATE INDEX IF NOT EXISTS presence_checks_activity_idx ON presence_checks (activity_id, created_at DESC);
UPDATE sessions SET status = 'closed' WHERE is_active = false AND status IS NULL;
UPDATE sessions SET status = 'closed' WHERE is_active = false AND status = 'active';
UPDATE sessions SET status = 'active' WHERE is_active = true AND (status IS NULL OR status = '');
CREATE TABLE IF NOT EXISTS player_follows (
  id SERIAL PRIMARY KEY,
  follower_id INTEGER NOT NULL,
  following_id INTEGER NOT NULL,
  created_at TIMESTAMP DEFAULT NOW() NOT NULL,
  UNIQUE(follower_id, following_id)
);
-- 📖 محتوى شرح الأدوار للاعب — يُحرَّر من لوحة الإدارة (RolesTab)
ALTER TABLE role_definitions ADD COLUMN IF NOT EXISTS one_liner VARCHAR(160);
ALTER TABLE role_definitions ADD COLUMN IF NOT EXISTS how_it_works TEXT;
ALTER TABLE role_definitions ADD COLUMN IF NOT EXISTS tips JSONB;
ALTER TABLE role_definitions ADD COLUMN IF NOT EXISTS extra_limits JSONB;
ALTER TABLE role_definitions ADD COLUMN IF NOT EXISTS interacts_with JSONB;
ALTER TABLE role_definitions ADD COLUMN IF NOT EXISTS phase_notes JSONB;
ALTER TABLE role_definitions ADD COLUMN IF NOT EXISTS acts_in_phases JSONB;

-- ══════════════════════════════════════════════════════
-- 🏙️ المدن — ترتيبٌ لكلّ مدينة داخل الموسم الواحد (2026-09)
-- المدينةُ صفةٌ للمكان؛ تُختَم على المباراة وتُجمَّد؛ وتُقسِّم إحصاءات الموسم
-- إلى صفٍّ لكلّ (لاعب، موسم، مدينة). كلُّ التاريخ الحاليّ عمّان (1).
-- بعد النشر: مصالحةٌ كاملة للموسم النشط ثمّ مقارنةُ بصمة صفوف عمّان باللقطة المرجعيّة.
-- ══════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS cities (
  id SERIAL PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  slug VARCHAR(40) UNIQUE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
INSERT INTO cities (id, name, slug, is_active, sort_order) VALUES
  (1, 'عمّان',   'amman', true,  1),
  (2, 'الزرقاء', 'zarqa', false, 2)
ON CONFLICT (id) DO NOTHING;
SELECT setval('cities_id_seq', GREATEST((SELECT MAX(id) FROM cities), 1));

-- 🗺️ نطاقُ المدينة على الخريطة: نقطةٌ ونصفُ قطر (نفسُ نموذج wa_groups) — للاقتراح والقياس لا للقرار
ALTER TABLE cities ADD COLUMN IF NOT EXISTS center_lat NUMERIC(9,6);
ALTER TABLE cities ADD COLUMN IF NOT EXISTS center_lng NUMERIC(9,6);
ALTER TABLE cities ADD COLUMN IF NOT EXISTS radius_km NUMERIC(6,2);

-- الأماكن: المدينة إلزاميّة بعد التعبئة
ALTER TABLE locations ADD COLUMN IF NOT EXISTS city_id INTEGER REFERENCES cities(id);
UPDATE locations SET city_id = 1 WHERE city_id IS NULL;
ALTER TABLE locations ALTER COLUMN city_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS idx_locations_city ON locations (city_id);

-- الغرف: مكانٌ مجمَّد (من الفعاليّة)
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS location_id INTEGER;
UPDATE sessions s SET location_id = a.location_id
  FROM activities a WHERE a.id = s.activity_id AND s.location_id IS NULL AND COALESCE(s.is_remote, false) = false;

-- المباريات: ختمُ المدينة — من مكان الفعاليّة، وإلا (تاريخ الموسم العادي بلا نشاط) عمّان
ALTER TABLE matches ADD COLUMN IF NOT EXISTS city_id INTEGER;
UPDATE matches m SET city_id = l.city_id
  FROM sessions s JOIN activities a ON a.id = s.activity_id JOIN locations l ON l.id = a.location_id
  WHERE s.id = m.session_id AND m.city_id IS NULL AND COALESCE(s.is_remote, false) = false;
UPDATE matches m SET city_id = 1
  FROM seasons se WHERE se.id = m.season_id AND se.type = 'REGULAR' AND m.city_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = m.session_id AND COALESCE(s.is_remote, false) = true);
CREATE INDEX IF NOT EXISTS idx_matches_season_city ON matches (season_id, city_id);

-- إحصاءات الموسم: بُعدُ المدينة + قيدُ الوحدانيّة الجديد
ALTER TABLE player_season_stats ADD COLUMN IF NOT EXISTS city_id INTEGER;
UPDATE player_season_stats pss SET city_id = 1
  FROM seasons se WHERE se.id = pss.season_id AND se.type = 'REGULAR' AND pss.city_id IS NULL;
ALTER TABLE player_season_stats DROP CONSTRAINT IF EXISTS player_season_stats_player_id_season_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_pss_player_season_city
  ON player_season_stats (player_id, season_id, COALESCE(city_id, 0));
CREATE INDEX IF NOT EXISTS idx_pss_season_city_rank
  ON player_season_stats (season_id, city_id, rank_tier, rank_rr DESC);

-- دفترُ المكافآت: المدينة من الفعاليّة، وإلا عمّان للمواسم العاديّة
ALTER TABLE rank_bonuses ADD COLUMN IF NOT EXISTS city_id INTEGER;
UPDATE rank_bonuses rb SET city_id = l.city_id
  FROM activities a JOIN locations l ON l.id = a.location_id
  WHERE a.id = rb.activity_id AND rb.city_id IS NULL;
UPDATE rank_bonuses rb SET city_id = 1
  FROM seasons se WHERE se.id = rb.season_id AND se.type = 'REGULAR' AND rb.city_id IS NULL;

-- اللاعب: مدينةٌ أساسيّة (تفضيلُ عرض) — تُستنتج لمن له مباراة
ALTER TABLE players ADD COLUMN IF NOT EXISTS home_city_id INTEGER;
ALTER TABLE players ADD COLUMN IF NOT EXISTS home_city_source VARCHAR(10);
UPDATE players p SET home_city_id = 1, home_city_source = 'inferred'
  WHERE p.home_city_id IS NULL AND COALESCE(p.lifetime_matches, 0) > 0;

-- رسائل الترقية: القيد يحمل المدينة
ALTER TABLE whatsapp_rank_notifications ADD COLUMN IF NOT EXISTS city_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE whatsapp_rank_notifications DROP CONSTRAINT IF EXISTS whatsapp_rank_notifications_player_id_rank_tier_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_rank_player_city_tier
  ON whatsapp_rank_notifications (player_id, city_id, rank_tier);
-- ⚔️ مواجهة النهار الوجاهيّة — أثرها في دفتر المباراة (2026-09-11)
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS confrontation_initiated BOOLEAN DEFAULT false;
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS confrontation_outcome VARCHAR(20);
-- 🗳️ نبض الإقناع (2026-09-12)
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS pulse_wins INTEGER DEFAULT 0;
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS pulse_vindicated BOOLEAN DEFAULT false;
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS pulse_correct_votes INTEGER DEFAULT 0;

-- 🎯 الحماية تُبطل القنص في ليل القاعة والليلة الواحدة أيضاً (2026-10-04) — كان الليلُ الآليّ وحده
--    يمنعه. مرّةً واحدةً بمفتاحٍ في one_time_migrations: لو حُذفت القاعدة من لوحة الإدارة لاحقاً
--    فلا تعيدها النشرةُ التالية.
CREATE TABLE IF NOT EXISTS one_time_migrations (key VARCHAR(100) PRIMARY KEY, ran_at TIMESTAMP DEFAULT NOW() NOT NULL);
WITH claim AS (
  INSERT INTO one_time_migrations (key) VALUES ('snipe-protect-rule-2026-10-04')
  ON CONFLICT DO NOTHING RETURNING key
)
INSERT INTO interaction_rules (ability_a, ability_b, condition, resolution, result_event, priority)
SELECT 'SNIPE', 'PROTECT', 'SAME_TARGET'::interaction_condition, 'B_CANCELS_A'::interaction_resolution, 'ASSASSINATION_BLOCKED', 3
FROM claim
WHERE NOT EXISTS (SELECT 1 FROM interaction_rules WHERE ability_a = 'SNIPE' AND ability_b = 'PROTECT');

-- 🕴️ جولة «الليلة الأولى» (2026-11-15): حالة الجولة لكلّ لاعب + لقطة الأهليّة مرّةً واحدة.
--    guide_due: NULL = حسابٌ أُنشئ بعد اللقطة (يُقيَّم عند أوّل سؤال: لم يلعب مباراةً قط ⇒ جديد).
--    اللقطة تَسِم من كان آخر نشاطه قبل ١ تشرين الثاني ٢٠٢٦ بتوقيت عمّان (٢١:٠٠ UTC في ٣١/١٠) أو لم ينشط
--    قط — لأنّ last_active_at يُختم مع أوّل طلبٍ مصادَق، ففحصُه لاحقاً لا يجد عائداً واحداً.
ALTER TABLE players ADD COLUMN IF NOT EXISTS guide_due BOOLEAN;
ALTER TABLE players ADD COLUMN IF NOT EXISTS guide_step VARCHAR(40);
ALTER TABLE players ADD COLUMN IF NOT EXISTS guide_started_at TIMESTAMP;
ALTER TABLE players ADD COLUMN IF NOT EXISTS guide_deferred_at TIMESTAMP;
ALTER TABLE players ADD COLUMN IF NOT EXISTS guide_done_at TIMESTAMP;
WITH claim AS (
  INSERT INTO one_time_migrations (key) VALUES ('first-night-guide-snapshot-2026-11-15')
  ON CONFLICT DO NOTHING RETURNING key
)
UPDATE players SET guide_due = (last_active_at IS NULL OR last_active_at < TIMESTAMP '2026-10-31 21:00:00')
FROM claim
WHERE players.guide_due IS NULL;

-- 🗂️ قوالب اللعبة (الخطّة الموحّدة 2026-11-20): «قوالبي» لكلّ موجّه، و«قوالب النادي» staff_id NULL.
--    جدولٌ مستقلّ — حفظ «قيمي» القديم يمسح كلّ مفاتيح staff.game_defaults عدا أنماط المقاعد.
CREATE TABLE IF NOT EXISTS game_templates (
  id SERIAL PRIMARY KEY,
  staff_id INTEGER NULL,
  scope VARCHAR(10) NOT NULL DEFAULT 'mine',
  name VARCHAR(60) NOT NULL,
  plan JSONB NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS game_templates_staff_idx ON game_templates (staff_id);

-- 🚪 الدخول المتأخّر (المرحلة 4): وسمُ المجنَّد ومن دخل بعد البداية في سجلّ المباراة
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS joined_round INTEGER;
ALTER TABLE match_players ADD COLUMN IF NOT EXISTS recruited BOOLEAN DEFAULT false;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS late_entry JSONB;

-- 🔮 موسم النبوءة (2026-11-26): محتوى الموسم + مسودّته. المسودّة في جدولٍ مستقلّ فلا تظهر في أيّ
--    قائمة مواسم ولا تأخذ رقماً قبل تفعيلها (أداة التبديل --from-draft). تُنشأ مرّةً واحدة بمفتاح.
ALTER TABLE seasons ADD COLUMN IF NOT EXISTS content_pack VARCHAR(30);
CREATE TABLE IF NOT EXISTS season_drafts (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  content_pack VARCHAR(30) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  activated_season_id INTEGER,
  activated_at TIMESTAMP
);
-- قصّة الموسم للإدارة (الفصول والسرّ) — في القاعدة لا في الكود لأنّ المستودع عامّ (2026-11-27)
ALTER TABLE season_drafts ADD COLUMN IF NOT EXISTS content JSONB;
WITH claim AS (
  INSERT INTO one_time_migrations (key) VALUES ('prophecy-season-draft-2026-11-26')
  ON CONFLICT DO NOTHING RETURNING key
)
INSERT INTO season_drafts (name, content_pack)
SELECT 'النبوءة', 'PROPHECY' FROM claim;
SQL
then
  say "   ✅ الترحيل تمّ"
  rm -f "$MIGRATION_LOG"
else
  fail "فشل الترحيل — هذا ما قالته القاعدة:"
  cat "$MIGRATION_LOG" >&2
  rm -f "$MIGRATION_LOG"
  rollback
  exit 1
fi

# ── 6. بوّابة الصحّة — هي التي تقرّر النجاح، لا نهاية السكربت ──
say ""
say "5️⃣  انتظار استجابة الخادم…"
HEALTHY=0
for i in $(seq 1 "$HEALTH_TRIES"); do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 4 "$HEALTH_URL" || true)"
  if [ "$CODE" = "200" ]; then HEALTHY=1; say "   ✅ استجاب بعد ${i}ث"; break; fi
  sleep 1
done

if [ "$HEALTHY" != "1" ]; then
  fail "الخادم لم يستجب خلال ${HEALTH_TRIES}ث — آخر ٤٠ سطراً من السجلّ:"
  docker logs mafia-prod-backend-1 --tail 40 >&2 || true
  rollback
  exit 1
fi

# الواجهة أيضاً — «الخادم حيّ» لا يعني «الموقع يفتح»
FRONT_CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 6 http://localhost:3010 || true)"
if [ "$FRONT_CODE" != "200" ] && [ "$FRONT_CODE" != "307" ] && [ "$FRONT_CODE" != "308" ]; then
  fail "الواجهة ردّت ${FRONT_CODE} بدل 200 — آخر ٣٠ سطراً:"
  docker logs mafia-prod-frontend-1 --tail 30 >&2 || true
  rollback
  exit 1
fi
say "   ✅ الواجهة ترد (${FRONT_CODE})"

# ── 7. تنظيف الصور ──
say ""
say "6️⃣  تنظيف الصور القديمة…"
docker image prune -f >/dev/null
# نُبقي آخر ٣ صور تراجع فقط — ما زاد يملأ القرص بلا فائدة
for svc in backend frontend; do
  docker images --format '{{.Repository}}:{{.Tag}}' \
    | grep -E "^mafia-prod-${svc}:rollback-" | sort -r | tail -n +4 \
    | xargs -r -n1 docker rmi -f >/dev/null 2>&1 || true
done

trap - ERR
say ""
say "✅ ══════════════════════════════════════════"
say "   نُشر بنجاح — الخادم والواجهة يستجيبان"
say "   🌐 https://club-mafia.grade.sbs"
say "   💾 نسخة احتياطية: $BACKUP"
say "   🔙 للتراجع: docker tag mafia-prod-backend:rollback-${STAMP} mafia-prod-backend:latest && docker compose up -d"
say "══════════════════════════════════════════════"
