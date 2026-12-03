// 🧪 سقف الحجز من الدون (2026-12-03): كم يُثبَّت وكم ينتظر، وقراءة زرّ البطاقة — بلا قاعدة
// تشغيل: npx tsx src/scripts/test-cap-split.ts
import { capSplit, parseResConfirm } from '../services/whatsapp-bot.service.js';
let pass = 0, fail = 0;
const ok = (n: string, c: boolean, x = '') => { if (c) { pass++; console.log('  ✅ ' + n); } else { fail++; console.log('  ❌ ' + n + (x ? ' — ' + x : '')); } };
ok('يكفي ⟵ الكلّ مثبّت', capSplit(4, 3, 'normal') === 3);
ok('يكفي بالضبط ⟵ الكلّ', capSplit(4, 4, 'normal') === 4);
ok('لا يكفي وضغط تأكيد عاديّ ⟵ لا شيء مثبّت (الكلّ انتظار)', capSplit(2, 5, 'normal') === 0);
ok('«ثبت المتاح والباقي انتظار» ⟵ المتاح فقط', capSplit(2, 5, 'split') === 2);
ok('«كلّنا انتظار» حتّى لو في متّسع ⟵ لا شيء', capSplit(9, 3, 'wait') === 0);
ok('تقسيم وفضي مكان أكثر لحظة الضغط ⟵ الكلّ مثبّت', capSplit(6, 5, 'split') === 5);
ok('تقسيم والمقاعد خلصت لحظة الضغط ⟵ لا شيء', capSplit(0, 5, 'split') === 0);
ok('متاح سالب (فوق السقف) ⟵ لا شيء', capSplit(-3, 2, 'split') === 0);
ok('بلا سقف (المتاح = العدد) ⟵ الكلّ', capSplit(7, 7, 'normal') === 7);
const a = parseResConfirm('res_confirm:524:5'); ok('زرّ عاديّ', !!a && a.activityId === 524 && a.people === 5 && a.mode === 'normal');
const b = parseResConfirm('res_confirm:524:5:s'); ok('زرّ التقسيم', !!b && b.mode === 'split' && b.people === 5);
const c = parseResConfirm('res_confirm:524:5:w'); ok('زرّ كلّنا انتظار', !!c && c.mode === 'wait');
ok('معرّف غريب مرفوض', parseResConfirm('res_confirm:524:5:x') === null && parseResConfirm('res_cancel') === null);
// ٤٢ اليوم: ٣٨ محجوز، المتاح ٤
ok('اليوم: ٣٨/٤٢ وطلب ٦ بالتقسيم ⟵ ٤ مثبّت و٢ انتظار', capSplit(42 - 38, 6, 'split') === 4);
ok('اليوم: ٣٨/٤٢ وطلب ٦ بالتأكيد العاديّ ⟵ ما بيتثبّت شي فوق ٤٢', capSplit(42 - 38, 6, 'normal') === 0);
console.log(`\n══════ ${pass} نجح · ${fail} فشل ══════`); process.exit(fail ? 1 : 0);
