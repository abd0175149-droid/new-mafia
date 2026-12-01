# ══════════════════════════════════════════════════════
# 🎵 عامل «فقرات» — تنزيل الأغنية + المقاطع + فصل صوت المغنّي + الكلمات (معالج فقط، بلا GPU)
# النماذج (Demucs + Whisper) تُنزَّل أول مرّة إلى الـ volume ‏fakarat_models (/models) وتبقى.
# ══════════════════════════════════════════════════════

# yt-dlp يرفض node أقدم من 22 لحلّ تحدّيات يوتيوب، ونسخة دبيان (apt nodejs) أقدم من ذلك
# → ننسخ ملفّ node الرسمي وحده من صورته.
FROM node:22-bookworm-slim AS node

FROM python:3.11-slim-bookworm

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HF_HOME=/models/hf \
    TORCH_HOME=/models/torch \
    HF_HUB_DISABLE_TELEMETRY=1 \
    HF_HUB_DISABLE_PROGRESS_BARS=1 \
    UPLOADS_DIR=/app/uploads \
    FQ_THREADS=3

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates libstdc++6 \
  && rm -rf /var/lib/apt/lists/*

COPY --from=node /usr/local/bin/node /usr/local/bin/node

WORKDIR /app

# torch من فهرس CPU أولاً (≈ ثلث حجم نسخة CUDA) — بعدها demucs يجده مثبّتاً فلا يسحب غيره
RUN pip install --index-url https://download.pytorch.org/whl/cpu torch torchaudio

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY worker.py .

# nice 10: المعالج للباكند واللعبة أولاً، والعامل يأخذ الفائض
CMD ["nice", "-n", "10", "python", "-u", "worker.py"]
