'use client';
// 🔇 لابتوب الصوت للبنجو انلغى (قرار المالك 2026-12-02): صوت الفقرات صار من شاشة العرض أو جوّال الليدر،
// والليدر بيختار من واجهته (زرّ 🔊). هالصفحة بتضلّ بس عشان اللي محفوظ عنده الرابط يعرف وين صار.
import Link from 'next/link';

export default function BingoSoundPage() {
  return <div dir="rtl" style={{ position: 'fixed', inset: 0, background: '#050505', color: '#efe8da', display: 'grid', placeItems: 'center', fontFamily: 'Tajawal, system-ui, sans-serif', padding: 24, textAlign: 'center' }}>
    <div style={{ maxWidth: 520, display: 'grid', gap: 14 }}>
      <h1 style={{ margin: 0, font: '700 30px Amiri, serif', color: '#C5A059' }}>🔊 صوت الفقرات صار من مكان ثاني</h1>
      <p style={{ margin: 0, lineHeight: 1.8 }}>ما في لابتوب صوت ولا رابط خاصّ بعد اليوم. الصوت بيطلع من <b>شاشة العرض</b> أو من <b>جوّال الليدر</b>،
        والليدر بيختار من زرّ 🔊 بواجهته.</p>
      <p style={{ margin: 0, color: '#9a8f7e', lineHeight: 1.8 }}>إذا هاد اللابتوب موصول بالشاشة والسمّاعات: افتح شاشة العرض، واضغط فيها «🔊 الصوت من هاي الشاشة».</p>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
        <Link href="/bingo/tv" style={{ padding: '12px 18px', borderRadius: 14, background: '#C5A059', color: '#110d08', fontWeight: 800, textDecoration: 'none' }}>افتح شاشة العرض</Link>
        <Link href="/bingo/host" style={{ padding: '12px 18px', borderRadius: 14, border: '1px solid #2a241c', color: '#efe8da', textDecoration: 'none' }}>واجهة الليدر</Link>
      </div>
    </div>
  </div>;
}
