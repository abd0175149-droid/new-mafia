// إطار «MAFIA CLUB» الموحّد لصور الشخصيّات — البورتريه من Gemini، والإطار والشعار مركّبان بدقّة (الشعار الحقيقيّ لا يُعاد رسمه)
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');
const SCR = 'C:/Users/abdul/AppData/Local/Temp/claude/s/414067962639/scratchpad';
const SRC = process.env.PERSONA_SRC || (SCR + '/gemini');   // أصول Gemini (2048×2048): don.jpeg lucia.jpeg salvo.jpeg
const REPO = 'c:/Projects/new mafia/unified-mafia';
const LOGO = REPO + '/frontend/public/launch/logo-gold.svg';
const OUT = process.argv[2] || (SCR + '/framed');   // للنشر: frontend/public/personas/v<N> ثمّ حدّث PERSONA_*.image في lines.ts
const S = 1024, C = S / 2;
// القصّ لكلّ شخصيّة: PERSONA_CROPS (JSON) يتقدّم؛ وإلّا مربّع الصورة كلّه. الأسماء: PERSONA_NAMES (افتراضيّاً الثلاثة)
const NAMES = (process.env.PERSONA_NAMES || 'don,lucia,salvo').split(',').map(s => s.trim()).filter(Boolean);
const CROPS = process.env.PERSONA_CROPS ? JSON.parse(process.env.PERSONA_CROPS) : {};
const srcOf = (name) => ['.png', '.jpeg', '.jpg', '.webp'].map(e => path.join(SRC, name + e)).find(f => fs.existsSync(f));
const R_OUT = 0.488 * S, R_IN = 0.458 * S;

// الطبقة فوق الصورة: تعتيم الأطراف، وتلاشٍ أسفل، والزوايا سوداء، والحلقتان الذهبيّتان، والاسم
const overlay = `
<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
  <defs>
    <radialGradient id="vig" cx="50%" cy="46%" r="52%">
      <stop offset="62%" stop-color="#000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000" stop-opacity="0.55"/>
    </radialGradient>
    <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.52" stop-color="#07060a" stop-opacity="0"/>
      <stop offset="0.68" stop-color="#07060a" stop-opacity="0.55"/>
      <stop offset="1" stop-color="#07060a" stop-opacity="0.96"/>
    </linearGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f6e3a1"/>
      <stop offset="0.35" stop-color="#d4a94a"/>
      <stop offset="0.6" stop-color="#9c7425"/>
      <stop offset="0.85" stop-color="#e9c977"/>
      <stop offset="1" stop-color="#b8892f"/>
    </linearGradient>
    <linearGradient id="goldText" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f7e7b0"/>
      <stop offset="0.55" stop-color="#d6ad55"/>
      <stop offset="1" stop-color="#a87d2c"/>
    </linearGradient>
    <mask id="outside">
      <rect width="${S}" height="${S}" fill="#fff"/>
      <circle cx="${C}" cy="${C}" r="${R_OUT}" fill="#000"/>
    </mask>
    <clipPath id="disc"><circle cx="${C}" cy="${C}" r="${R_OUT}"/></clipPath>
  </defs>
  <g clip-path="url(#disc)">
    <rect width="${S}" height="${S}" fill="url(#vig)"/>
    <rect width="${S}" height="${S}" fill="url(#fade)"/>
  </g>
  <rect width="${S}" height="${S}" fill="#07060a" mask="url(#outside)"/>
  <!-- اللوحة: سوداء بحافّة ذهبيّة مقوّسة، يجلس عليها الشعار والاسم -->
  <g clip-path="url(#disc)">
    <path d="M0,${0.735 * S} Q${C},${0.6549999999999999 * S} ${S},${0.735 * S} L${S},${S} L0,${S} Z" fill="#07060a" fill-opacity="0.97"/>
  </g>
  <path d="M${C - 0.40 * S},${(0.735 - 0.004) * S} Q${C},${0.6509999999999999 * S} ${C + 0.40 * S},${(0.735 - 0.004) * S}" fill="none" stroke="url(#gold)" stroke-width="3"/>
  <circle cx="${C}" cy="${C}" r="${R_OUT - 7}" fill="none" stroke="url(#gold)" stroke-width="14"/>
  <circle cx="${C}" cy="${C}" r="${R_IN}" fill="none" stroke="url(#gold)" stroke-width="3" stroke-opacity="0.9"/>
  <text x="${C}" y="${0.893 * S}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-weight="700"
        font-size="${0.039 * S}" letter-spacing="${0.012 * S}" fill="url(#goldText)">MAFIA CLUB</text>
</svg>`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const LH = Math.round(0.15 * S);                       // ارتفاع الشعار
  const logo = await sharp(LOGO, { density: 300 }).resize({ height: LH }).png().toBuffer();
  const lm = await sharp(logo).metadata();
  const logoTop = Math.round(0.705 * S);
  // ظلّ خفيف تحت الشعار ليبرز فوق أيّ ثياب
  const glow = await sharp({ create: { width: lm.width + 60, height: LH + 60, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: await sharp(logo).tint({ r: 0, g: 0, b: 0 }).toBuffer(), left: 30, top: 30 }])
    .blur(14).png().toBuffer();
  const over = Buffer.from(overlay);
  const results = {};
  for (const name of NAMES) {
    const file = srcOf(name);
    if (!file) throw new Error('no source for ' + name + ' in ' + SRC);
    const m = await sharp(file).metadata();
    const side = Math.min(m.width, m.height);
    const c = CROPS[name] || { left: Math.floor((m.width - side) / 2), top: 0, width: side, height: side };
    const base = await sharp(file).extract(c).resize(S, S).toBuffer();
    const framed = await sharp(base)
      .composite([
        { input: over, left: 0, top: 0 },
        { input: glow, left: Math.round(C - (lm.width + 60) / 2), top: logoTop - 30, blend: 'over' },
        { input: logo, left: Math.round(C - lm.width / 2), top: logoTop },
      ])
      .png().toBuffer();
    results[name] = framed;
    await sharp(framed).jpeg({ quality: 90, mozjpeg: true }).toFile(path.join(OUT, `${name}-hd.jpg`));
    await sharp(framed).resize(512, 512).webp({ quality: 86 }).toFile(path.join(OUT, `${name}.webp`));
  }
  // معاينة: كما في واتساب (دائرة) وكما هي (مربّع)
  const tile = 400, pad = 24;
  const circ = Buffer.from(`<svg width="${tile}" height="${tile}"><circle cx="${tile / 2}" cy="${tile / 2}" r="${tile / 2}" fill="#fff"/></svg>`);
  const comps = [];
  let x = pad;
  for (const name of NAMES) {
    const sq = await sharp(results[name]).resize(tile, tile).png().toBuffer();
    const round = await sharp(sq).composite([{ input: circ, blend: 'dest-in' }]).png().toBuffer();
    comps.push({ input: round, left: x, top: pad });
    comps.push({ input: sq, left: x, top: pad * 2 + tile });
    x += tile + pad;
  }
  await sharp({ create: { width: x, height: tile * 2 + pad * 3, channels: 4, background: '#1b1b1f' } })
    .composite(comps).png().toFile(path.join(OUT, 'preview.png'));
  console.log('ok', OUT);
})().catch(e => { console.error(e); process.exit(1); });
