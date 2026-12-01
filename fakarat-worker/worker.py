# -*- coding: utf-8 -*-
# ══════════════════════════════════════════════════════
# 🎵 عامل «فقرات» — يحوّل رابط يوتيوب إلى أغنية جاهزة لفقرات البنغو
# المرجع: عقد «فقرات» (قسمَا Worker وFiles). الجداول ينشئها الباكند — العامل يقرأ ويحدّث فقط.
#   queued   → تنزيل → master → مقاطع (rev/ans/intro/lead) → فصل صوت المغنّي (inst) → الكلمات → ready
#   reclip   → إعادة المقاطع الأربعة من master بنقطتَي hook_start / intro_start المحفوظتين
#   relyrics → إعادة الكلمات فقط (من صوت المغنّي المخزّن، أو فصلٌ جديد إن غاب) — ولا تُمسّ إن عدّلها المشرف
# مهمّة واحدة بكل مرّة، ويتوقّف قبل كل خطوة ثقيلة ما دامت لعبة حيّة شغّالة.
# تجربة محلية بلا قاعدة بيانات ولا Redis:
#   python worker.py --local <رابط> <مجلد>   → الملفات الستّة + result.json داخل المجلد
# ══════════════════════════════════════════════════════
import argparse
import gc
import glob
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import traceback
from contextlib import contextmanager

# ── الإعدادات (قبل استيراد numpy/torch كي تُحترم حدود الخيوط) ──
THREADS = max(1, int(os.environ.get("FQ_THREADS", "3") or 3))
for _v in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS"):
    os.environ[_v] = str(THREADS)

import numpy as np  # noqa: E402

UPLOADS_DIR = os.environ.get("UPLOADS_DIR", "/app/uploads")
DATABASE_URL = os.environ.get("DATABASE_URL", "")
REDIS_URL = os.environ.get("REDIS_URL", "")
POLL_S = int(os.environ.get("FQ_POLL_S", "10") or 10)      # فحص الطابور
PAUSE_S = int(os.environ.get("FQ_PAUSE_S", "60") or 60)    # إعادة فحص اللعبة الحيّة أثناء التوقّف
MAX_MIN = float(os.environ.get("FQ_MAX_MINUTES", "15") or 15)   # أطول أغنية نقبلها (حماية الذاكرة والمعالج)
MIN_SONG_S = 30

try:
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
except Exception:
    pass

# ── الصوت: المواصفات الموحّدة للملفات (عقد Files) ──
NORM = "loudnorm=I=-14:TP=-1.5:LRA=11"
ENC = ["-ac", "2", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "192k"]
HOOK_LEN, INTRO_LEN, LEAD_LEN = 9.0, 3.0, 14.0
CLIP_KEYS = ("rev", "ans", "intro", "lead")
FILE_RE = re.compile(r"^(master|rev|ans|intro|lead|inst)-[0-9a-f]{8}\.mp3$")
# صوت المغنّي المخزّن لإعادة الكلمات: اسم عشوائي طويل لأن مجلد الأغنية يُخدَم علناً (express.static)
VOC_RE = re.compile(r"^vocals-[0-9a-f]{16}\.flac$")

# ── نصوص الخطوات (تظهر للمشرف كما هي) ──
T_DOWNLOAD = "بنزّل الأغنية…"
T_MASTER = "بجهّز الأغنية الكاملة…"
T_CLIP = "بقطّع المقاطع…"
T_SEPARATE = "بفصل صوت المغنّي…"
T_MODEL = "بجهّز نموذج الكلمات…"
T_LYRICS = "بكتب الكلمات…"
T_SAVE = "بحفظ النتيجة…"
T_PAUSED = "متوقّف مؤقتاً لأن في لعبة شغّالة"
T_READY = "جاهزة"
T_READY_EDITED = "جاهزة (الكلمات معدّلة يدوياً وما انمسّت)"
T_REQUEUED = "رجعت للدور (العامل انعاد تشغيله)"
E_ORPHAN = "انقطعت المعالجة لأن العامل وقف فجأة — اضغط «أعد المحاولة»"
E_SIGNIN = "يوتيوب طلب تسجيل دخول لهاد الرابط، جرّب رفع ملف أو رابط ثاني"


def log(*a):
    print(time.strftime("[%Y-%m-%d %H:%M:%S]"), *a, flush=True)


def secs(t0):
    return round(time.time() - t0, 1)


class Fail(Exception):
    """فشل بسبب معروف — نصّه العربي القصير يُحفظ في error كما هو."""


class Cancelled(Exception):
    """الصف تغيّر من برّا (انحذف، أو المشرف طلب إعادة) — نوقف بهدوء ونمسح ما كتبناه."""


class Stop(BaseException):
    """SIGTERM (إيقاف الحاوية) — نرجّع المهمّة للدور قبل الخروج."""


@contextmanager
def phase(reason):
    """يحوّل أي خطأ غير متوقّع داخل الخطوة إلى سبب عربي قصير + اسم الخطأ للتشخيص."""
    try:
        yield
    except (Fail, Cancelled):
        raise
    except MemoryError:
        raise Fail(f"{reason} (الذاكرة ما كفّت)")
    except Exception as ex:
        log(traceback.format_exc())
        raise Fail(f"{reason} ({type(ex).__name__})")


# ══════════════════════════════════════════════════════
# 📁 الملفات والمسارات
# ══════════════════════════════════════════════════════
def song_dir(song_id):
    return os.path.join(UPLOADS_DIR, "fakarat", "songs", str(song_id))


def disk_to_public(path, song_id):
    return f"/uploads/fakarat/songs/{song_id}/{os.path.basename(path)}"


def public_to_disk(pub, inside=None):
    """مسار علني /uploads/... → مسار على القرص، ويرفض أي خروج عن المجلد المسموح."""
    if not isinstance(pub, str) or not pub.startswith("/uploads/"):
        return None
    base = os.path.realpath(inside or UPLOADS_DIR)
    p = os.path.realpath(os.path.join(UPLOADS_DIR, pub[len("/uploads/"):]))
    try:
        if os.path.commonpath([p, base]) != base:
            return None
    except ValueError:
        return None
    return p


def new_file(rep, folder, key, ext="mp3", nhex=4):
    p = os.path.join(folder, f"{key}-{secrets.token_hex(nhex)}.{ext}")
    rep.created.append(p)
    return p


def newest_vocals(folder):
    c = [os.path.join(folder, f) for f in os.listdir(folder) if VOC_RE.match(f)] if os.path.isdir(folder) else []
    return max(c, key=os.path.getmtime) if c else None


def rm(path):
    try:
        if path and os.path.isfile(path):
            os.remove(path)
    except OSError as ex:
        log("rm:", path, ex)


def prune(folder, keep):
    """يمسح الملفات المستبدَلة وبقايا المحاولات المقطوعة — بس أسماء العامل نفسه."""
    if not os.path.isdir(folder):
        return
    for f in os.listdir(folder):
        if (FILE_RE.match(f) or VOC_RE.match(f)) and f not in keep:
            rm(os.path.join(folder, f))


# ══════════════════════════════════════════════════════
# 🔊 ffmpeg — أدوات صغيرة
# ══════════════════════════════════════════════════════
def ff(args, reason):
    r = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", *args], capture_output=True)
    if r.returncode != 0:
        log("ffmpeg:", r.stderr.decode("utf-8", "replace")[-800:])
        raise Fail(reason)


def probe_duration(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                       capture_output=True, text=True)
    try:
        return round(float(r.stdout.strip()), 2)
    except ValueError:
        return None


def load_mono(path, sr):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", path, "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
                         capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32)


# ══════════════════════════════════════════════════════
# 🎯 اللازمة وبداية الصوت (منقولة من clips2.py المجرّبة؛ المجموع التراكمي = نفس الالتفاف بسرعة أكبر)
# ══════════════════════════════════════════════════════
AN_SR = 4000


def _moving_sum(x, n):
    c = np.concatenate(([0.0], np.cumsum(x, dtype=np.float64)))
    return c[n:] - c[:-n]


def find_hook(a, sr=AN_SR, L=HOOK_LEN):
    """بداية أعلى ٩ ثوانٍ صوتاً (طاقة كل ثانية، خطوة نصف ثانية) بين ٢٥٪ و٧٥٪ من الأغنية."""
    a = a.astype(np.float64)
    w = int(L * sr)
    if len(a) < 2 * sr:
        return 0.0
    e = _moving_sum(a ** 2, sr)
    lo, hi = int(len(a) * 0.25), int(len(a) * 0.75) - w
    best, bi = -1, lo
    for i in range(lo, hi, sr // 2):
        s = e[i:i + w - sr].mean()
        if s > best:
            best, bi = s, i
    return round(bi / sr, 1)


def find_onset(a, sr=AN_SR):
    """أول ١٠٠ م.ث فوق max(0.02, 6٪ من القمّة) ناقص ٠٫٠٥ ث."""
    a = a.astype(np.float64)
    n = sr // 10
    if len(a) <= n:
        return 0.0
    r = np.sqrt(np.maximum(_moving_sum(a ** 2, n) / n, 0))
    th = max(0.02, r.max() * 0.06)
    i = int(np.argmax(r > th))
    return round(max(0, i / sr - 0.05), 2)


def clamp_points(hook, intro, duration):
    hook = max(0.0, min(float(hook), max(0.0, duration - HOOK_LEN)))
    intro = max(0.0, min(float(intro), max(0.0, duration - INTRO_LEN)))
    return round(hook, 2), round(intro, 2)


# ══════════════════════════════════════════════════════
# ✂️ المقاطع: بالعكس / الجواب / المقدّمة / «كمّل الكلمة»
# ══════════════════════════════════════════════════════
def make_clips(rep, master, hook, intro, folder, keys=CLIP_KEYS):
    out = {}
    fade = f"afade=t=in:d=0.25,afade=t=out:st={HOOK_LEN - 0.6}:d=0.6,{NORM}"
    for k in keys:
        dst = new_file(rep, folder, k)
        if k == "rev":
            args = ["-ss", f"{hook:.3f}", "-t", f"{HOOK_LEN}", "-i", master, "-af", "areverse," + fade]
        elif k == "ans":
            args = ["-ss", f"{hook:.3f}", "-t", f"{HOOK_LEN}", "-i", master, "-af", fade]
        elif k == "intro":
            args = ["-ss", f"{intro:.3f}", "-t", f"{INTRO_LEN}", "-i", master,
                    "-af", f"afade=t=out:st={INTRO_LEN - 0.4}:d=0.4,{NORM}"]
        else:  # lead: ١٤ ث تنتهي تماماً عند اللازمة، دخول ناعم ثانية وقطع حادّ
            s0 = max(0.0, hook - LEAD_LEN)
            args = ["-ss", f"{s0:.3f}", "-t", f"{max(0.5, hook - s0):.3f}", "-i", master, "-af", f"afade=t=in:d=1,{NORM}"]
        ff([*args, "-map_metadata", "-1", *ENC, dst], "ما قدرت أقطّع المقاطع")
        out[k] = dst
    return out


# ══════════════════════════════════════════════════════
# ⬇️ التنزيل (yt-dlp) — منقول من song_dl.py
# ══════════════════════════════════════════════════════
def _clean(s, n):
    s = re.sub(r"[\x00-\x1f\x7f]", " ", str(s or ""))
    return re.sub(r"\s+", " ", s).strip()[:n]


def describe(info):
    """العنوان والفنان والقناة و«Provided to YouTube by …» من معلومات يوتيوب."""
    desc = info.get("description") or ""
    title = info.get("title") or ""
    ch = info.get("channel") or info.get("uploader") or ""
    m = re.search(r"Provided to YouTube by ([^\n]+)", desc)
    official = f"Provided to YouTube by {m.group(1).strip()}" if m else ""
    track = info.get("track") or ""
    artist = (info.get("artists") or [info.get("artist") or ""])[0] or ""
    artist = artist.split(",")[0].strip()
    if not track:
        t = re.sub(r"\s*[\(\[\|].*$", "", title).strip()
        parts = [p.strip() for p in re.split(r"\s+[-–|]\s+", t) if p.strip()]
        ar = [p for p in parts if re.search(r"[؀-ۿ]", p)]
        if len(parts) >= 2:
            artist, track = (parts[0], parts[1])
        else:
            track = parts[0] if parts else title
        # شقّ عربي بعد | غالباً «الفنان - الأغنية» بالعربي
        m2 = re.search(r"\|\s*([^|]*[؀-ۿ][^|]*)$", title)
        if m2:
            p2 = [p.strip() for p in re.split(r"\s+[-–]\s+", m2.group(1)) if p.strip()]
            if len(p2) >= 2:
                artist, track = p2[0], re.sub(r"\s*\(.*\)$", "", p2[1])
        elif ar and len(ar) >= 2:
            artist, track = ar[0], ar[1]
    if not artist:
        artist = re.sub(r"\s*-\s*Topic$", "", ch)
    return {"title": _clean(track, 160), "artist": _clean(artist, 160), "channel": _clean(ch, 160),
            "official": _clean(official, 160), "video_id": _clean(info.get("id"), 40)}


def ytdlp_reason(msg):
    m = msg.lower()
    if "sign in to confirm" in m and "age" not in m:
        return E_SIGNIN
    if "confirm your age" in m or "age-restricted" in m or "inappropriate for some users" in m:
        return "الفيديو مقيّد بالعمر ويوتيوب طالب تسجيل دخول، جرّب رفع ملف أو رابط ثاني"
    if "private video" in m or "video unavailable" in m or "has been removed" in m or "no longer available" in m:
        return "الفيديو مش متاح (محذوف أو خاص)"
    if "not available in your country" in m or "geo restrict" in m or "geo-restrict" in m:
        return "الفيديو محجوب ببلد السيرفر، جرّب رابط ثاني"
    if "members-only" in m or "join this channel" in m:
        return "الفيديو للمشتركين بالقناة بس، جرّب رابط ثاني"
    if "unsupported url" in m:
        return "الرابط مش مدعوم"
    if "429" in m or "too many requests" in m:
        return "يوتيوب حاظر الطلبات مؤقتاً، جرّب بعد شوي"
    if "timed out" in m or "connection" in m or "temporary failure" in m or "unable to download" in m:
        return "انقطع الاتصال أثناء التنزيل، جرّب كمان مرّة"
    return "ما قدرت أنزّل الأغنية من الرابط"


def download(url, work, rep, p0, p1):
    import yt_dlp
    state = {"cancel": False}

    def hook(d):
        if d.get("status") != "downloading":
            return
        tot = d.get("total_bytes") or d.get("total_bytes_estimate")
        if tot:
            try:
                rep.progress(p0 + (p1 - p0) * min(1.0, (d.get("downloaded_bytes") or 0) / tot))
            except Cancelled:
                state["cancel"] = True
                raise

    opts = {"quiet": True, "no_warnings": True, "noplaylist": True, "noprogress": True, "playlist_items": "1",
            "retries": 5, "socket_timeout": 30, "format": "bestaudio/best",
            "outtmpl": os.path.join(work, "src.%(ext)s"), "progress_hooks": [hook]}
    if shutil.which("node"):
        opts["js_runtimes"] = {"node": {}}   # تحدّيات يوتيوب (node ≥ 22)
    try:
        with yt_dlp.YoutubeDL(opts) as y:
            info = y.extract_info(url, download=False)
            if info.get("_type") == "playlist":
                ents = [e for e in (info.get("entries") or []) if e]
                if not ents:
                    raise Fail("الرابط قائمة تشغيل فاضية")
                info = ents[0]
            if info.get("is_live"):
                raise Fail("الرابط بثّ مباشر، مش أغنية")
            dur = info.get("duration")
            if dur and dur > MAX_MIN * 60:
                raise Fail(f"المقطع أطول من {int(MAX_MIN)} دقيقة — الرابط غالباً مش لأغنية وحدة")
            y.process_ie_result(info, download=True)
    except (Fail, Cancelled):
        raise
    except Exception as ex:
        if state["cancel"]:
            raise Cancelled()
        log("yt-dlp:", str(ex)[:600])
        raise Fail(ytdlp_reason(str(ex)))
    files = [f for f in glob.glob(os.path.join(work, "src.*")) if not f.endswith((".part", ".ytdl", ".json"))]
    if not files:
        raise Fail("ما قدرت أنزّل الأغنية من الرابط")
    return max(files, key=os.path.getsize), describe(info)


def get_source(row, work, rep):
    """مصدر الصوت: رابط (yt-dlp)، أو ملف مرفوع على الخادم (/uploads/...)، أو master السابق إن لم يوجد رابط."""
    url = (row.get("url") or "").strip()
    if url.startswith("/uploads/"):
        p = public_to_disk(url)
        if not p or not os.path.isfile(p):
            raise Fail("ملف الأغنية المرفوع مش موجود")
        return p, {}
    if not url:
        p = public_to_disk((row.get("files") or {}).get("master"), song_dir(row["id"]))
        if p and os.path.isfile(p):
            return p, {}
        raise Fail("ما في رابط ولا ملف للأغنية")
    if not re.match(r"^https?://", url, re.I):
        raise Fail("الرابط لازم يبدأ بـ https://")
    return download(url, work, rep, 1, 14)


# ══════════════════════════════════════════════════════
# 🎤 فصل صوت المغنّي (Demucs htdemucs على المعالج) — منقول من karaoke_test.py
#    الموسيقى = طبول + باص + الباقي. الكتابة بـ soundfile (torchaudio.save يحتاج torchcodec).
# ══════════════════════════════════════════════════════
def separate(master, work, rep, p0, p1):
    import torch
    import soundfile as sf
    import demucs.api
    torch.set_num_threads(THREADS)

    def cb(d):
        L = d.get("audio_length") or 0
        if d.get("state") != "start" or not L:
            return
        models = d.get("models") or 1
        frac = (d.get("model_idx_in_bag", 0) + min(1.0, d.get("segment_offset", 0) / L)) / models
        rep.progress(p0 + (p1 - p0) * frac)

    sep = demucs.api.Separator(model="htdemucs", device="cpu", jobs=0, progress=False, callback=cb)
    origin, stems = sep.separate_audio_file(master)
    sr = sep.samplerate
    voc = stems["vocals"]
    inst = stems["drums"] + stems["bass"] + stems["other"]
    del origin, stems, sep
    vw, iw = os.path.join(work, "vocals.wav"), os.path.join(work, "inst.wav")
    sf.write(vw, voc.T.numpy(), sr, subtype="FLOAT")
    sf.write(iw, inst.T.numpy(), sr, subtype="FLOAT")
    del voc, inst
    gc.collect()
    return vw, iw


def store_separation(rep, vw, iw, folder, want_inst=True):
    """inst → mp3 علني؛ صوت المغنّي → flac أحادي 16 كيلو (لإعادة الكلمات بلا فصل جديد)."""
    inst = None
    if want_inst:
        inst = new_file(rep, folder, "inst")
        ff(["-i", iw, "-map_metadata", "-1", *ENC, inst], "فشل حفظ الموسيقى بدون صوت المغنّي")
    voc = new_file(rep, folder, "vocals", "flac", 8)
    ff(["-i", vw, "-ac", "1", "-ar", "16000", "-c:a", "flac", voc], "فشل حفظ صوت المغنّي")
    rm(vw)
    rm(iw)
    return inst, voc


# ══════════════════════════════════════════════════════
# 📝 الكلمات — وصفة lyrics_v6.py كما هي (مجرّبة):
#    تقطيع صوت المغنّي عند السكتات ← حذف القطع الخافتة ← كتابة كل قطعة لحالها ← حذف هلوسات يوتيوب
#    ← طيّ التكرار الآلي ← أسطر على توقيت الكلمات.  ⛔ لا فلتر compression_ratio أبداً (يحذف اللازمات الحقيقية)
# ══════════════════════════════════════════════════════
W_SR = 16000
BAD = ["ترجمة نانسي", "نانسي قنقر", "اشتركوا في القناة", "اشتركوا", "شكرا للمشاهدة", "شكراً للمشاهدة", "المترجم", "ترجمة"]
_norm = lambda t: re.sub(r"[ً-ْـ]", "", t)  # noqa: E731
BADN = [_norm(b) for b in BAD]


def split_chunks(a):
    """قطع ≤ ٢٥ ث مقصوصة عند سكتات ≥ ٠٫٦ ث (إطارات ١٠٠ م.ث)، وبلا القطع الخافتة."""
    SR = W_SR
    hop = SR // 10
    if len(a) <= hop * 2:
        return []
    rms = np.array([np.sqrt(np.mean(a[i:i + hop] ** 2)) for i in range(0, len(a) - hop, hop)])
    th = max(0.01, np.percentile(rms, 95) * 0.08)
    voiced = rms > th
    chunks, start, last_v = [], None, None
    for i, v in enumerate(voiced):
        t = i / 10
        if v:
            if start is None:
                start = t
            last_v = t
        if start is not None and ((not v and t - last_v >= 0.6) or t - start >= 25):
            chunks.append((max(0, start - 0.3), min(len(a) / SR, last_v + 0.4)))
            start = None
    if start is not None:
        chunks.append((max(0, start - 0.3), len(a) / SR))
    chunks = [c for c in chunks if c[1] - c[0] >= 0.8]
    if not chunks:
        return []

    def crms(c):
        x = a[int(c[0] * SR):int(c[1] * SR)]
        return float(np.sqrt(np.mean(x ** 2))) if len(x) else 0

    loud = np.percentile([crms(c) for c in chunks], 75)
    return [c for c in chunks if crms(c) >= loud * 0.35]


def drop_hallucinations(words):
    def is_bad(seq):
        return any(b in _norm(" ".join(x["w"] for x in seq)) for b in BADN)
    clean, buf = [], []
    for w in words:
        buf.append(w)
        if len(buf) > 6:
            clean.append(buf.pop(0))
        if is_bad(buf[-4:]):
            buf = []
    return clean + buf


def collapse_loops(ws):
    """إذا تكرّرت آخر n كلمات (n=1..4) ثلاث مرّات متتالية تنحذف النسخة الثالثة."""
    out = []
    for w in ws:
        out.append(w)
        for n in (1, 2, 3, 4):
            if len(out) >= 3 * n and [x["w"] for x in out[-n:]] == [x["w"] for x in out[-2 * n:-n]] == [x["w"] for x in out[-3 * n:-2 * n]]:
                del out[-n:]
                break
    return out


def to_lines(words):
    lines, cur = [], []
    for w in words:
        if cur and (w["s"] - cur[-1]["e"] > 0.5 or w["e"] - cur[0]["s"] > 7 or len(cur) >= 9):
            lines.append(cur)
            cur = []
        cur.append(w)
    if cur:
        lines.append(cur)
    return [{"s": l[0]["s"], "e": l[-1]["e"], "t": " ".join(x["w"] for x in l),
             "c": round(sum(x["p"] for x in l) / len(l), 2)} for l in lines]


def transcribe(voc_path, title, artist, rep, p0, p1):
    from faster_whisper import WhisperModel
    a = load_mono(voc_path, W_SR)
    chunks = split_chunks(a)
    stats = {"chunks": len(chunks), "words": 0, "lines": 0}
    if not chunks:
        return [], stats
    rep.step(None, T_MODEL)
    t0 = time.time()
    model = WhisperModel("large-v3-turbo", device="cpu", compute_type="int8", cpu_threads=THREADS)
    stats["model_load_s"] = secs(t0)
    rep.step(None, T_LYRICS)
    if title and artist:
        prompt = f"أغنية «{title}» لـ{artist}."
    elif title:
        prompt = f"أغنية «{title}»."
    else:
        prompt = None
    words = []
    for k, (s0, s1) in enumerate(chunks):
        seg = a[int(s0 * W_SR):int(s1 * W_SR)]
        # compression_ratio_threshold هنا عتبة «إعادة المحاولة بحرارة أعلى» فقط (كما في v6) — ليست فلتراً يحذف شيئاً
        segs, _ = model.transcribe(seg, language="ar", beam_size=5, word_timestamps=True, vad_filter=False,
                                   condition_on_previous_text=False, initial_prompt=prompt,
                                   temperature=[0.0, 0.2, 0.4], compression_ratio_threshold=2.2,
                                   no_speech_threshold=0.6)
        for s in segs:
            if s.no_speech_prob > 0.6:
                continue
            for w in (s.words or []):
                if w.word.strip():
                    words.append({"w": w.word.strip(), "s": round(s0 + w.start, 2), "e": round(s0 + w.end, 2),
                                  "p": w.probability})
        rep.progress(p0 + (p1 - p0) * (k + 1) / len(chunks))
    del model
    gc.collect()
    words = collapse_loops(drop_hallucinations(words))
    lines = to_lines(words)
    stats.update(words=len(words), lines=len(lines))
    return lines, stats


def karaoke_from(lyrics):
    ss = [l.get("s") for l in (lyrics or []) if isinstance(l, dict) and isinstance(l.get("s"), (int, float))]
    return round(max(0.0, min(ss) - 5), 2) if ss else None


# ══════════════════════════════════════════════════════
# 🧩 المسار الكامل — مشترك بين العامل والتجربة المحلية (لا يلمس القاعدة)
# ══════════════════════════════════════════════════════
def pipeline_full(rep, row, folder):
    T = rep.timings
    os.makedirs(folder, exist_ok=True)
    work = tempfile.mkdtemp(prefix=f"fq-{row['id']}-")
    try:
        # ١) التنزيل
        t = time.time()
        rep.step("downloading", T_DOWNLOAD, 1)
        src, meta = get_source(row, work, rep)
        T["download"] = secs(t)
        rep.meta(meta)
        title = (row.get("title") or "").strip() or meta.get("title", "")
        artist = (row.get("artist") or "").strip() or meta.get("artist", "")

        # ٢) الأغنية الكاملة + المقاطع
        t = time.time()
        rep.step("clipping", T_MASTER, 15)
        master = new_file(rep, folder, "master")
        ff(["-i", src, "-map", "0:a:0", "-vn", "-map_metadata", "-1", "-af", NORM, *ENC, master],
           "ما قدرت أجهّز ملف الأغنية (الملف مش صوت؟)")
        duration = probe_duration(master)
        if not duration or duration < MIN_SONG_S:
            raise Fail(f"المقطع أقصر من {MIN_SONG_S} ثانية — مش أغنية")
        rep.step(None, T_CLIP, 20)
        with phase("ما قدرت أقطّع المقاطع"):
            a = load_mono(master, AN_SR)
            hook = row.get("hook_start")
            intro = row.get("intro_start")
            hook = find_hook(a) if hook is None else hook
            intro = find_onset(a) if intro is None else intro
            del a
            hook, intro = clamp_points(hook, intro, duration)
            files = make_clips(rep, master, hook, intro, folder)
        files["master"] = master
        T["clipping"] = secs(t)

        # ٣) فصل صوت المغنّي (ثقيل — يتوقّف وقت اللعبة الحيّة)
        rep.step("separating", T_SEPARATE, 25)
        rep.wait_if_live()
        t = time.time()
        with phase("فشل فصل صوت المغنّي"):
            vw, iw = separate(master, work, rep, 25, 68)
            files["inst"], voc = store_separation(rep, vw, iw, folder)
        T["separating"] = secs(t)

        # ٤) الكلمات (ثقيل) — تُترك كما هي إن عدّلها المشرف
        lyrics, stats = None, {}
        if not row.get("lyrics_edited"):
            rep.step("transcribing", T_LYRICS, 70)
            rep.wait_if_live()
            t = time.time()
            with phase("فشلت كتابة الكلمات"):
                lyrics, stats = transcribe(voc, title, artist, rep, 72, 98)
            T["transcribing"] = secs(t)
        return {"files": files, "vocals": voc, "hook": hook, "intro": intro, "duration": duration,
                "lyrics": lyrics, "stats": stats, "meta": meta, "title": title, "artist": artist}
    finally:
        shutil.rmtree(work, ignore_errors=True)


# ══════════════════════════════════════════════════════
# 🗄️ القاعدة (psycopg 3) — اتصال واحد autocommit مع إعادة اتصال تلقائية
# ══════════════════════════════════════════════════════
class Db:
    def __init__(self, url):
        self.url = url
        self._conn = None

    def conn(self):
        import psycopg
        from psycopg.rows import dict_row
        if self._conn is None or self._conn.closed or self._conn.broken:
            self._conn = psycopg.connect(self.url, autocommit=True, row_factory=dict_row, connect_timeout=10,
                                         application_name="fakarat-worker")
        return self._conn

    def close(self):
        try:
            if self._conn is not None:
                self._conn.close()
        except Exception:
            pass
        self._conn = None

    def run(self, q, p=None, fetch=None):
        import psycopg
        for attempt in (0, 1):
            try:
                with self.conn().cursor() as cur:
                    cur.execute(q, p)
                    if fetch == "one":
                        return cur.fetchone()
                    if fetch == "all":
                        return cur.fetchall()
                    return cur.rowcount
            except psycopg.OperationalError:
                self.close()
                if attempt:
                    raise
                time.sleep(2)


# ── أخذ مهمّة واحدة بذرّية (SKIP LOCKED): reclip أسرع شي، بعدين relyrics، بعدين الطابور بالترتيب ──
CLAIM_SQL = """
WITH c AS (
  SELECT id, status AS job FROM fq_songs
  WHERE status IN ('queued', 'reclip', 'relyrics')
  ORDER BY CASE status WHEN 'reclip' THEN 0 WHEN 'relyrics' THEN 1 ELSE 2 END, id
  LIMIT 1 FOR UPDATE SKIP LOCKED)
UPDATE fq_songs s SET
  status = CASE c.job WHEN 'queued' THEN 'downloading' WHEN 'reclip' THEN 'clipping' ELSE 'transcribing' END,
  step = CASE c.job WHEN 'queued' THEN %(t1)s WHEN 'reclip' THEN %(t2)s ELSE %(t3)s END,
  progress = 0, error = '', paused = false, updated_at = now()
FROM c WHERE s.id = c.id
RETURNING c.job, s.id, s.status, s.step, s.url, s.title, s.artist, s.hook_start, s.intro_start,
          s.karaoke_start, s.files, s.lyrics, s.lyrics_edited, s.duration
"""

IN_PROGRESS = ("downloading", "clipping", "separating", "transcribing")


def recover_orphans(db):
    """عند الإقلاع: أي صف عالق «قيد المعالجة» تيتّم بموت العامل (OOM/انقطاع كهرباء) → failed.
    (الإيقاف المنظّم بـ SIGTERM يرجّع المهمّة للدور بنفسه.) لا نعيدها تلقائياً كي لا تدور أغنية تقتل العامل للأبد."""
    rows = db.run("UPDATE fq_songs SET status = 'failed', error = %s, step = '', paused = false, updated_at = now() "
                  "WHERE status = ANY(%s) RETURNING id", (E_ORPHAN, list(IN_PROGRESS)), fetch="all")
    for r in rows or []:
        log(f"song #{r['id']}: orphaned in-progress row → failed")


# ══════════════════════════════════════════════════════
# ⏸️ اللعبة الحيّة — لا خطوة ثقيلة وقت البنغو أو المافيا
# ══════════════════════════════════════════════════════
_redis = None
GAME_TTL = 86400          # setGameState في الباكند يكتب game:<roomId> بـ EX 86400 مع كل حفظ
LIVE_FRESH_S = 3 * 3600   # غرفة ما انكتبت حالتها من ٣ ساعات = مهجورة، مش لعبة حيّة


def _redis_client():
    global _redis
    if _redis is None and REDIS_URL:
        import redis
        _redis = redis.Redis.from_url(REDIS_URL, decode_responses=True, socket_timeout=5, socket_connect_timeout=3)
    return _redis


def mafia_live():
    r = _redis_client()
    if r is None:
        return False
    # نصّ العقد حرفياً
    for _ in r.scan_iter(match="room:*:state", count=500):
        return True
    # المفاتيح الفعلية في هذا المستودع: game:<roomId> (و game:code:* مجرّد ربط) — حيّة إن كانت المرحلة بين الأدوار ونهاية اللعبة
    for key in r.scan_iter(match="game:*", count=500):
        if key.startswith("game:code:"):
            continue
        ttl = r.ttl(key)
        if isinstance(ttl, int) and 0 < ttl < GAME_TTL - LIVE_FRESH_S:
            continue
        raw = r.get(key)
        if not raw:
            continue
        try:
            st = json.loads(raw)
        except ValueError:
            continue
        phase_ = st.get("phase") if isinstance(st, dict) else None
        if phase_ and phase_ not in ("LOBBY", "GAME_OVER"):
            return True
    return False


def live_event(db):
    try:
        r = db.run("SELECT EXISTS (SELECT 1 FROM bingo_games WHERE status IN ('doors', 'live') AND NOT is_test) AS live",
                   fetch="one")
        if r and r["live"]:
            return "bingo"
    except Exception as ex:
        if type(ex).__name__ != "UndefinedTable":
            log("live check (pg):", str(ex)[:200])
    try:
        if mafia_live():
            return "mafia"
    except Exception as ex:
        log("live check (redis):", str(ex)[:200])
    return None


# ══════════════════════════════════════════════════════
# 📣 التقدّم: نسخة القاعدة (Job) ونسخة التجربة المحلية (LocalRep)
# ══════════════════════════════════════════════════════
class Rep:
    def __init__(self):
        self.created = []    # ملفات كتبناها بهالمهمّة — تنمسح إن ما اكتملت
        self.timings = {}
        self.paused_s = 0.0
        self.text = ""

    def cleanup(self):
        for p in self.created:
            rm(p)
        self.created = []


class LocalRep(Rep):
    def __init__(self):
        super().__init__()
        self._p = -10
        self.meta_ = {}

    def step(self, status, text, progress=None):
        self.text = text
        log(f"[{status or '·'}] {text}" + (f" ({int(progress)}%)" if progress is not None else ""))

    def progress(self, p):
        if int(p) >= self._p + 10:
            self._p = int(p)
            log(f"   … {int(p)}%")

    def wait_if_live(self):
        pass

    def meta(self, m):
        self.meta_ = m


class Job(Rep):
    def __init__(self, db, row):
        super().__init__()
        self.db, self.row = db, row
        self.id, self.kind, self.status = row["id"], row["job"], row["status"]
        self.text = row.get("step") or ""
        self.t0 = time.time()
        self._last, self._lastp = 0.0, -1

    def _update(self, sets, extra=""):
        cols = ", ".join([f"{k} = %({k})s" for k in sets] + ([extra] if extra else []))
        n = self.db.run(f"UPDATE fq_songs SET {cols}, updated_at = now() WHERE id = %(_id)s AND status = %(_st)s",
                        {**sets, "_id": self.id, "_st": self.status})
        if n == 0:
            raise Cancelled()

    def step(self, status, text, progress=None):
        sets = {"step": text[:80]}
        if status:
            sets["status"] = status
        if progress is not None:
            sets["progress"] = max(0, min(99, int(progress)))
            self._lastp = sets["progress"]
        self._update(sets)
        self.text = text
        if status and status != self.status:
            log(f"song #{self.id}: {self.status} → {status}")
            self.status = status

    def progress(self, p):
        p = max(0, min(99, int(p)))
        now = time.time()
        if p <= self._lastp or now - self._last < 3:
            return
        self._last, self._lastp = now, p
        self._update({"progress": p})

    def wait_if_live(self):
        t0 = None
        while True:
            why = live_event(self.db)
            if not why:
                break
            if t0 is None:
                t0 = time.time()
                log(f"song #{self.id}: paused ({why} live)")
                self._update({"paused": True, "step": T_PAUSED})
            time.sleep(PAUSE_S)
            self._update({"paused": True})   # نبضة + تأكّد أن الصف ما زال لنا
        if t0 is not None:
            self.paused_s += time.time() - t0
            log(f"song #{self.id}: resumed after {round(self.paused_s)}s")
            self._update({"paused": False, "step": self.text[:80]})

    def meta(self, m):
        if not m:
            return
        keys = ("title", "artist", "channel", "official", "video_id")
        frag = ", ".join(f"{k} = CASE WHEN COALESCE({k}, '') = '' THEN %({k})s ELSE {k} END" for k in keys)
        n = self.db.run(f"UPDATE fq_songs SET {frag}, updated_at = now() WHERE id = %(_id)s AND status = %(_st)s",
                        {**{k: m.get(k, "") for k in keys}, "_id": self.id, "_st": self.status})
        if n == 0:
            raise Cancelled()

    def cleanup(self):
        """مثل الأصل، لكن لا يمسح ملفاً صار الصف يشير إليه (لو وصل الإيقاف لحظة الحفظ)."""
        try:
            r = self.db.run("SELECT files FROM fq_songs WHERE id = %s", (self.id,), fetch="one")
            files = r["files"] if r and isinstance(r["files"], dict) else {}
            used = {os.path.basename(v) for v in files.values() if isinstance(v, str)}
            self.created = [p for p in self.created if os.path.basename(p) not in used]
        except Exception:
            pass
        super().cleanup()

    def fail(self, msg):
        try:
            self.db.run("UPDATE fq_songs SET status = 'failed', error = %s, step = '', paused = false, updated_at = now() "
                        "WHERE id = %s AND status = %s", (msg[:500], self.id, self.status))
        except Exception as ex:
            log("fail update:", ex)

    def requeue(self):
        """SIGTERM: رجّع المهمّة لحالتها الأصلية كي تُستأنف بعد إعادة التشغيل."""
        try:
            self.db.run("UPDATE fq_songs SET status = %s, step = %s, progress = 0, paused = false, updated_at = now() "
                        "WHERE id = %s AND status = %s", (self.kind, T_REQUEUED, self.id, self.status))
        except Exception as ex:
            log("requeue:", ex)


# ── الحفظ النهائي: كل النتائج دفعة وحدة (بقفل الصف)، بعدين مسح الملفات المستبدَلة ──
def finalize(job, files_disk, cols, lyrics=None, relyrics=False):
    from psycopg.types.json import Jsonb
    import psycopg
    folder = song_dir(job.id)
    pub = {k: disk_to_public(v, job.id) for k, v in files_disk.items() if v}
    T = dict(job.timings)
    T["total"] = secs(job.t0)
    if job.paused_s:
        T["paused"] = round(job.paused_s, 1)
    for attempt in (0, 1):
        try:
            conn = job.db.conn()
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute("SELECT status, files, lyrics, lyrics_edited, karaoke_start FROM fq_songs WHERE id = %s FOR UPDATE",
                                (job.id,))
                    r = cur.fetchone()
                    if not r or r["status"] != job.status:
                        raise Cancelled()
                    old = r["files"] if isinstance(r["files"], dict) else {}
                    files = {**old, **pub}
                    sets = {"status": "ready", "progress": 100, "error": "", "paused": False, "files": Jsonb(files),
                            "timings": Jsonb(T), "step": T_READY}
                    if r["lyrics_edited"]:
                        if relyrics:
                            sets["step"] = T_READY_EDITED
                        if r["karaoke_start"] is None and karaoke_from(r["lyrics"]) is not None:
                            sets["karaoke_start"] = karaoke_from(r["lyrics"])
                    elif lyrics is not None:
                        sets["lyrics"] = Jsonb(lyrics)
                        sets["karaoke_start"] = karaoke_from(lyrics)
                    sets.update({k: v for k, v in cols.items() if k != "duration"})
                    frag = [f"{k} = %({k})s" for k in sets if k != "timings"]
                    frag.append("timings = COALESCE(timings, '{}'::jsonb) || %(timings)s")
                    if "duration" in cols:
                        frag.append("duration = COALESCE(duration, %(duration)s)")
                        sets["duration"] = cols["duration"]
                    cur.execute(f"UPDATE fq_songs SET {', '.join(frag)}, processed_at = now(), updated_at = now() "
                                f"WHERE id = %(_id)s", {**sets, "_id": job.id})
            break
        except psycopg.OperationalError:
            job.db.close()
            if attempt:
                raise
            time.sleep(2)
    job.status = "ready"
    job.created = []   # صارت محفوظة — ما تنمسح
    # المستبدَل: الملفات القديمة المشار إليها + أي بقايا بأسماء العامل خارج المجموعة الحالية
    for k, v in old.items():
        if k in pub and v != files.get(k):
            rm(public_to_disk(v, folder))
    keep = {os.path.basename(v) for v in files.values() if isinstance(v, str)}
    voc = newest_vocals(folder)
    if voc:
        keep.add(os.path.basename(voc))
    prune(folder, keep)
    return T


# ══════════════════════════════════════════════════════
# 🛠️ المهامّ الثلاث
# ══════════════════════════════════════════════════════
def _master_of(row):
    p = public_to_disk((row.get("files") or {}).get("master"), song_dir(row["id"]))
    return p if p and os.path.isfile(p) else None


def do_full(job):
    res = pipeline_full(job, job.row, song_dir(job.id))
    job.step(None, T_SAVE, 99)
    cols = {"hook_start": res["hook"], "intro_start": res["intro"], "duration": res["duration"]}
    finalize(job, res["files"], cols, lyrics=res["lyrics"])
    st = res["stats"]
    log(f"song #{job.id}: lyrics lines={st.get('lines')} words={st.get('words')} chunks={st.get('chunks')}")


def do_reclip(job):
    row = job.row
    master = _master_of(row)
    if not master:
        log(f"song #{job.id}: no master on disk → full pipeline")
        return do_full(job)
    t = time.time()
    job.step(None, T_CLIP, 10)
    with phase("ما قدرت أقطّع المقاطع"):
        duration = probe_duration(master) or 0
        a = load_mono(master, AN_SR)
        hook = find_hook(a) if row.get("hook_start") is None else row["hook_start"]
        intro = find_onset(a) if row.get("intro_start") is None else row["intro_start"]
        del a
        hook, intro = clamp_points(hook, intro, duration)
        files = make_clips(job, master, hook, intro, song_dir(job.id))
    job.timings["clipping"] = secs(t)
    finalize(job, files, {"hook_start": hook, "intro_start": intro})


def do_relyrics(job):
    row = job.row
    if row.get("lyrics_edited"):
        log(f"song #{job.id}: lyrics edited by admin → untouched")
        finalize(job, {}, {}, relyrics=True)
        return
    master = _master_of(row)
    if not master:
        log(f"song #{job.id}: no master on disk → full pipeline")
        return do_full(job)
    folder = song_dir(job.id)
    files = {}
    voc = newest_vocals(folder)
    if not voc:
        job.step("separating", T_SEPARATE, 5)
        job.wait_if_live()
        t = time.time()
        work = tempfile.mkdtemp(prefix=f"fq-{job.id}-")
        try:
            with phase("فشل فصل صوت المغنّي"):
                vw, iw = separate(master, work, job, 5, 55)
                cur_inst = public_to_disk((row.get("files") or {}).get("inst"), folder)
                inst, voc = store_separation(job, vw, iw, folder, want_inst=not (cur_inst and os.path.isfile(cur_inst)))
                if inst:
                    files["inst"] = inst
        finally:
            shutil.rmtree(work, ignore_errors=True)
        job.timings["separating"] = secs(t)
    job.step("transcribing", T_LYRICS, 60)
    job.wait_if_live()
    t = time.time()
    with phase("فشلت كتابة الكلمات"):
        lyrics, st = transcribe(voc, (row.get("title") or "").strip(), (row.get("artist") or "").strip(), job, 62, 98)
    job.timings["transcribing"] = secs(t)
    job.step(None, T_SAVE, 99)
    finalize(job, files, {}, lyrics=lyrics, relyrics=True)
    log(f"song #{job.id}: lyrics lines={st.get('lines')} words={st.get('words')} chunks={st.get('chunks')}")


def run_job(db, row):
    job = Job(db, row)
    log(f"song #{job.id}: job={job.kind}")
    try:
        {"reclip": do_reclip, "relyrics": do_relyrics}.get(job.kind, do_full)(job)
        log(f"song #{job.id}: ready in {secs(job.t0)}s timings={json.dumps(job.timings)}")
    except Cancelled:
        log(f"song #{job.id}: row changed or deleted while processing → stopped, new files removed")
        job.cleanup()
        try:
            if not db.run("SELECT 1 AS x FROM fq_songs WHERE id = %s", (job.id,), fetch="one"):
                shutil.rmtree(song_dir(job.id), ignore_errors=True)
        except Exception:
            pass
    except Stop:
        job.cleanup()
        job.requeue()
        raise
    except Fail as ex:
        log(f"song #{job.id}: failed — {ex}")
        job.cleanup()
        job.fail(str(ex))
    except Exception as ex:
        log(traceback.format_exc())
        job.cleanup()
        job.fail(f"صار خطأ غير متوقّع ({type(ex).__name__})")
    finally:
        gc.collect()


# ══════════════════════════════════════════════════════
# 🔁 الحلقة الرئيسية
# ══════════════════════════════════════════════════════
def _on_term(signum, frame):
    raise Stop()


def serve():
    if not DATABASE_URL:
        log("DATABASE_URL is missing")
        sys.exit(2)
    signal.signal(signal.SIGTERM, _on_term)
    log(f"fakarat-worker up: threads={THREADS} uploads={UPLOADS_DIR} max={MAX_MIN}min")
    db = Db(DATABASE_URL)
    recovered, last_err = False, ""
    try:
        while True:
            try:
                if not recovered:
                    recover_orphans(db)
                    recovered = True
                row = db.run(CLAIM_SQL, {"t1": T_DOWNLOAD, "t2": T_CLIP, "t3": T_LYRICS}, fetch="one")
                last_err = ""
            except Exception as ex:
                msg = f"{type(ex).__name__}: {str(ex)[:200]}"
                if msg != last_err:   # جدول لم يُنشأ بعد / القاعدة نايمة — سطر واحد مش كل ١٠ ثوانٍ
                    log("db:", msg)
                    last_err = msg
                db.close()
                time.sleep(POLL_S)
                continue
            if row is None:
                time.sleep(POLL_S)
                continue
            run_job(db, row)
    except Stop:
        log("SIGTERM → bye")
    finally:
        db.close()


def run_local(url, outdir):
    """تجربة كاملة بلا قاعدة ولا Redis: الملفات + result.json في المجلد."""
    outdir = os.path.abspath(outdir)
    os.makedirs(outdir, exist_ok=True)
    rep = LocalRep()
    row = {"id": 0, "url": url, "title": "", "artist": "", "hook_start": None, "intro_start": None,
           "lyrics_edited": False, "lyrics": [], "files": {}}
    t0 = time.time()
    try:
        res = pipeline_full(rep, row, outdir)
    except Fail as ex:
        rep.cleanup()
        log("FAILED:", ex)
        sys.exit(1)
    rep.timings["total"] = secs(t0)
    out = {**res["meta"], "title": res["title"], "artist": res["artist"], "duration": res["duration"],
           "hook_start": res["hook"], "intro_start": res["intro"], "karaoke_start": karaoke_from(res["lyrics"]),
           "files": {k: os.path.basename(v) for k, v in res["files"].items()},
           "vocals": os.path.basename(res["vocals"]), "stats": res["stats"], "timings": rep.timings,
           "lyrics": res["lyrics"]}
    with open(os.path.join(outdir, "result.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    log("done:", json.dumps({k: out[k] for k in ("duration", "hook_start", "intro_start", "karaoke_start", "stats", "timings")},
                            ensure_ascii=False))


def main():
    ap = argparse.ArgumentParser(description="عامل «فقرات»")
    ap.add_argument("--local", nargs=2, metavar=("URL", "OUTDIR"), help="تجربة كاملة بلا قاعدة بيانات")
    a = ap.parse_args()
    if a.local:
        run_local(*a.local)
    else:
        serve()


if __name__ == "__main__":
    main()
