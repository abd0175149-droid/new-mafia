#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════
# بوّابة لرقم أعمالٍ إضافيّ في «العيلة» — نسخةٌ معزولة من ~/mafia-wa (بوّابة لكلّ رقم)
#
#   ./add-line.sh <code> <n>        مثال: ./add-line.sh lucia 2
#
#   n = رقم الحزمة:  ~/mafia-wa<n> · حاويات mafia-wa<n>-* · اسم مستعار mafia-wa<n> على mafia-prod_default
#                    منفذ اللوحة 127.0.0.1:(4129+n) · شبكة 10.(126+n).0.0/24
#
# ما يفعله (آمن للتكرار، ولا يطبع سرّاً):
#   1) ينسخ compose البوّابة الأولى ويغيّر الأسماء والمنفذ والشبكة فقط (الصورة والضبط كما هما)
#   2) يولّد أسرار هذه البوّابة في ~/mafia-wa<n>/.env (600)
#   3) يشغّلها، ويُنشئ جلسةً باسم <code> ومفتاح operator محصوراً بها، ويفحص العزل
#   4) يكتب OPENWA_<CODE>_API_KEY و OPENWA_<CODE>_WEBHOOK_SECRET في ~/mafia-prod/.env (بنسخة احتياطيّة)
#      — وهما الاسمان الافتراضيّان في wa_lines.api_key_env / webhook_secret_env
# بعده: نشر المافيا (يقرأ المتغيّرين)، ثمّ صفّ الرقم في wa_lines بعنوان http://mafia-wa<n>:2785
# والجلسة المطبوعة هنا، ثمّ الربط بالهاتف من «واتساب ← الأرقام».
# الويبهوك يسجّله خادم المافيا بنفسه لكلّ خطّ (ensureWebhook): /api/whatsapp/hooks/openwa?line=<code>
# ════════════════════════════════════════════════════════════════
set -euo pipefail
CODE="${1:?اكتب رمز الرقم، مثل lucia}"
N="${2:?اكتب رقم الحزمة، مثل 2}"
[[ "$CODE" =~ ^[a-z][a-z0-9_]{1,23}$ ]] || { echo "✗ الرمز: حروف صغيرة وأرقام"; exit 1; }
[[ "$N" =~ ^[2-9]$ ]] || { echo "✗ رقم الحزمة من 2 إلى 9"; exit 1; }
UP="$(echo "$CODE" | tr a-z A-Z)"
SRC="$HOME/mafia-wa"
DIR="$HOME/mafia-wa$N"
PORT=$((4129 + N))
NET=$((126 + N))
GWC="mafia-wa$N-gateway"

getv() { grep -E "^$1=" "${2:-.env}" 2>/dev/null | tail -1 | cut -d= -f2- || true; }
setv() { local f="${3:-.env}"; grep -vE "^$1=" "$f" > "$f.tmp" || true; printf '%s=%s\n' "$1" "$2" >> "$f.tmp"; mv "$f.tmp" "$f"; chmod 600 "$f"; }
rnd() { openssl rand -base64 64 | tr -dc A-Za-z0-9 | head -c "$1"; }
pyget() { python3 -c "import sys,json; d=json.load(sys.stdin); d=d.get('data',d) if isinstance(d,dict) else d; print(d.get('$1') or '')"; }
GWX() { docker exec -i "$GWC" curl -sS -H "X-API-Key: $1" -H 'Content-Type: application/json' "${@:2}"; }

# الشبكة والمنفذ لا يُستعملان من غيرنا
if ! docker network inspect "mafiawa${N}_default" >/dev/null 2>&1; then
  if docker network inspect -f '{{range .IPAM.Config}}{{.Subnet}}{{end}}' $(docker network ls -q) 2>/dev/null | grep -q "^10\.$NET\.0\.0/24$"; then
    echo "✗ الشبكة 10.$NET.0.0/24 مستعملة"; exit 1; fi
  if ss -ltn | grep -q "127.0.0.1:$PORT "; then echo "✗ المنفذ $PORT مستعمل"; exit 1; fi
fi

# 1) compose
mkdir -p "$DIR"; cd "$DIR"
if [ ! -f docker-compose.yml ]; then
  sed -e "s/^name: mafiawa$/name: mafiawa$N/" \
      -e "s/container_name: mafia-wa-/container_name: mafia-wa$N-/" \
      -e "s/GATEWAY_PORT:-4130/GATEWAY_PORT:-$PORT/g" \
      -e "s/aliases: \[mafia-wa\]/aliases: [mafia-wa$N]/" \
      -e "s#10\.122\.0\.0/24#10.$NET.0.0/24#; s#10\.122\.0\.1#10.$NET.0.1#" \
      -e "s/REDIS_HOST: \(redis\|mafia-wa-redis\)$/REDIS_HOST: mafia-wa$N-redis/" \
      "$SRC/docker-compose.yml" > docker-compose.yml
  sed -i "2i # 🌹 نسخةٌ من ~/mafia-wa للرقم «$CODE» — أنشأها ops/mafia-wa/add-line.sh في $(date +%F)" docker-compose.yml
fi
grep -q "container_name: $GWC" docker-compose.yml || { echo "✗ لم تتغيّر أسماء الحاويات"; exit 1; }
grep -q "aliases: \[mafia-wa$N\]" docker-compose.yml || { echo "✗ لم يتغيّر الاسم المستعار"; exit 1; }
grep -q "10.$NET.0.0/24" docker-compose.yml || { echo "✗ لم تتغيّر الشبكة"; exit 1; }
# «redis» وحده يُحلّ على mafia-prod_default إلى redis المافيا ⟵ طابورٌ مشترك تسحب منه البوّابات أحداث بعضها (2026-12-11)
grep -q "REDIS_HOST: mafia-wa$N-redis$" docker-compose.yml || { echo "✗ REDIS_HOST لا يشير إلى redis هذه البوّابة"; exit 1; }
echo "  ✔ compose: $DIR (منفذ $PORT، شبكة 10.$NET.0.0/24، اسم mafia-wa$N)"

# 2) الأسرار
touch .env; chmod 600 .env
for k in GW_MASTER_KEY:48 GW_KEY_PEPPER:48 GW_DB_PASSWORD:32 OPENWA_WEBHOOK_SECRET:48; do
  n=${k%%:*}; l=${k##*:}; [ -n "$(getv "$n")" ] || setv "$n" "$(rnd "$l")"
done
echo "  ✔ الأسرار في $DIR/.env (600)"

# 3) التشغيل + الجلسة + المفتاح المحصور
set -a; . ./.env; set +a
docker compose up -d 2>&1 | tail -3
ok=0
for i in $(seq 1 60); do docker exec "$GWC" curl -fsS http://localhost:2785/api/health/ready >/dev/null 2>&1 && ok=1 && break; sleep 3; done
[ "$ok" = 1 ] || { echo "✗ البوّابة لم تجهز"; docker logs --tail 40 "$GWC"; exit 1; }
echo "  ✔ البوّابة تعمل ($GWC)"

SID="$(getv OPENWA_SESSION_ID)"
if [ -z "$SID" ]; then
  SID="$(GWX "$GW_MASTER_KEY" -X POST http://localhost:2785/api/sessions -d "{\"name\":\"$CODE\",\"config\":{\"autoRejectCalls\":false}}" | pyget id)"
  [ -n "$SID" ] || { echo "✗ تعذّر إنشاء الجلسة"; exit 1; }
  setv OPENWA_SESSION_ID "$SID"
fi
if [ -z "$(getv OPENWA_API_KEY)" ]; then
  KEY="$(GWX "$GW_MASTER_KEY" -X POST http://localhost:2785/api/auth/api-keys -d "{\"name\":\"mafia-backend-$CODE\",\"role\":\"operator\",\"allowedSessions\":[\"$SID\"]}" | pyget apiKey)"
  [ -n "$KEY" ] || { echo "✗ تعذّر إنشاء المفتاح"; exit 1; }
  setv OPENWA_API_KEY "$KEY"; unset KEY
fi
K="$(getv OPENWA_API_KEY)"
own=$(docker exec "$GWC" curl -s -o /dev/null -w '%{http_code}' "http://localhost:2785/api/sessions/$SID" -H "X-API-Key: $K")
keys=$(docker exec "$GWC" curl -s -o /dev/null -w '%{http_code}' http://localhost:2785/api/auth/api-keys -H "X-API-Key: $K")
echo "  جلسة $CODE بمفتاح الخادم: $own (المتوقّع 200) · إدارة المفاتيح به: $keys (المتوقّع 403)"
[ "$own" = 200 ] && [ "$keys" = 403 ] || { echo "✗ فحص عزل المفتاح فشل"; exit 1; }

# 4) قيم خادم المافيا (أسماءٌ خاصّة بهذا الرقم — لا تمسّ OPENWA_* الخاصّة بالدون)
PROD="$HOME/mafia-prod/.env"
if [ -f "$PROD" ]; then
  cp "$PROD" "$PROD.bak-wa-$CODE-$(date +%Y%m%d-%H%M%S)"
  setv "OPENWA_${UP}_API_KEY" "$K" "$PROD"
  setv "OPENWA_${UP}_WEBHOOK_SECRET" "$(getv OPENWA_WEBHOOK_SECRET)" "$PROD"
  echo "  ✔ ~/mafia-prod/.env: OPENWA_${UP}_API_KEY و OPENWA_${UP}_WEBHOOK_SECRET (نسخة احتياطيّة بجانبه)"
fi
unset K
echo "✔ تمّت. صفّ wa_lines: code=$CODE · gateway_url=http://mafia-wa$N:2785 · session_id=$SID"
