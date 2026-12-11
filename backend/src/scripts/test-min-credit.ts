// 🧪 خصم التكملة المدفوعة (قرار المالك 2026-12-11) — بلا قاعدة بيانات: npx tsx src/scripts/test-min-credit.ts
// minCreditOf(التكملة المحصَّلة، الحدّ اللازم الآن، ما خُصم سابقاً، قيمة المكان في هذه الفاتورة)
import { minCreditOf } from '../services/fnb-invoice.service.js';

let pass = 0, fail = 0;
function eq(name: string, got: number, want: number) {
  if (Math.abs(got - want) < 0.0001) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} — got ${got}, want ${want}`); }
}

eq('دفع تكملة 2 ثم طلب 3.25 ⟵ ينخصم 2', minCreditOf(2, 0, 0, 3.25), 2);
eq('الطلب الجديد 1 فقط ⟵ الخصم لا يتجاوزه', minCreditOf(2, 0, 0, 1), 1);
eq('خُصمت قبل ⟵ لا خصم ثانٍ', minCreditOf(2, 0, 2, 5), 0);
eq('ما زال لازماً 0.5 من الحدّ ⟵ يخصم الباقي 1.5', minCreditOf(2, 0.5, 0, 5), 1.5);
eq('لم يدفع تكملة ⟵ لا خصم', minCreditOf(0, 0, 0, 5), 0);
eq('الحدّ اللازم أكبر ممّا دفع ⟵ لا خصم', minCreditOf(2, 3, 0, 5), 0);
eq('لا طلبات جديدة ⟵ لا خصم (لا نقد يُردّ)', minCreditOf(2, 0, 0, 0), 0);
eq('قيمة سالبة ⟵ صفر', minCreditOf(2, 0, 0, -1), 0);
eq('تقريب لخانتين', minCreditOf(1.005, 0, 0, 5), 1.01);

console.log(`\n${pass} ✅ · ${fail} ❌`);
process.exit(fail ? 1 : 0);
