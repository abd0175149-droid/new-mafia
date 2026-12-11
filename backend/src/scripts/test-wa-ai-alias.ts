// اختبار بلا قاعدة بيانات: الاسم البديل لما يُرسل للنموذج + كشف رفض المرشّح
//   docker compose exec -T -w /app backend npx tsx src/scripts/test-wa-ai-alias.ts
import { makeAliasFn, aliasContents, aliasDeep, geminiBlockReason } from '../services/wa-ai-alias.js';

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean) => { if (cond) { pass++; console.log('✅', name); } else { fail++; console.log('❌', name); } };

const entries = [{ playerId: 501, convId: 77, from: ['Xoxo', 'زوزو'], to: 'لين' }];

const byConv = makeAliasFn(entries, { id: 77, playerId: null });
const byPlayer = makeAliasFn(entries, { id: 5, playerId: 501 });
const other = makeAliasFn(entries, { id: 5, playerId: 9 });
ok('rule matches by conversation', !!byConv);
ok('rule matches by player', !!byPlayer);
ok('another conversation is untouched', other === null);
ok('empty list ⇒ null', makeAliasFn([], { id: 77 }) === null);
ok('malformed entry ignored', makeAliasFn([{ convId: 77 } as any], { id: 77 }) === null);

const f = byConv!;
ok('case-insensitive replace', f('Xoxo hazim / XOXO / xoxo') === 'لين hazim / لين / لين');
ok('Arabic spelling replaced', f('يا زوزو') === 'يا لين');
ok('regex chars in name are literal', makeAliasFn([{ convId: 1, from: ['a.b'], to: 'Z' }], { id: 1 })!('axb a.b') === 'axb Z');

const contents: any[] = [
  { role: 'user', parts: [{ text: 'Xoxo hazim' }] },
  { role: 'model', parts: [{ text: 'تمام يا Xoxo' }] },
  { role: 'model', parts: [{ functionCall: { name: 'x', args: { name: 'Xoxo' } }, thoughtSignature: 'sig' }] },
  { role: 'user', parts: [{ functionResponse: { name: 'x', response: { result: { name: 'Xoxo', n: 3, at: null } } } }] },
];
const out = aliasContents(contents, f);
ok('user text aliased', out[0].parts[0].text === 'لين hazim');
ok('model text aliased', out[1].parts[0].text === 'تمام يا لين');
ok('signed functionCall part kept verbatim', out[2].parts[0] === contents[2].parts[0]);
ok('tool result aliased', out[3].parts[0].functionResponse.response.result.name === 'لين');
ok('non-string values kept', out[3].parts[0].functionResponse.response.result.n === 3 && out[3].parts[0].functionResponse.response.result.at === null);
ok('input not mutated', contents[0].parts[0].text === 'Xoxo hazim');
ok('aliasDeep nested arrays', JSON.stringify(aliasDeep({ a: ['Xoxo', { b: 'xoxo' }] }, f)) === JSON.stringify({ a: ['لين', { b: 'لين' }] }));

ok('blockReason from promptFeedback', geminiBlockReason({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }) === 'PROHIBITED_CONTENT');
ok('blockReason from finishReason', geminiBlockReason({ candidates: [{ finishReason: 'SAFETY' }] }) === 'SAFETY');
ok('normal STOP is not a block', geminiBlockReason({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'hi' }] } }] }) === null);
ok('MAX_TOKENS is not a block', geminiBlockReason({ candidates: [{ finishReason: 'MAX_TOKENS' }] }) === null);

console.log(`\n${pass} نجح · ${fail} فشل`);
process.exit(fail ? 1 : 0);
