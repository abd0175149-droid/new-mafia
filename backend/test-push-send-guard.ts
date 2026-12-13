// npx tsx test-push-send-guard.ts — حارس الإشعار المكرّر (بلا قاعدة)
import fs from 'fs';
import { pushSendKey, claimPushSend, duplicateMessage, latestDevices, __resetPushGuard, PUSH_DUP_WINDOW_MS, STAFF_DEVICES_MAX } from './src/services/push-send-guard.js';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean) => { if (ok) pass++; else { fail++; console.log('❌', name); } };

// ── المفتاح ──
const base = { title: 'النداء الاخير', body: 'الليلة ٧', target: 'all', targetAudience: 'both' };
t('same text same audience ⇒ same key', pushSendKey(base) === pushSendKey({ ...base, data: { imageUrl: 'x' } }));
t('whitespace ignored', pushSendKey(base) === pushSendKey({ ...base, title: '  النداء   الاخير ' }));
t('other audience ⇒ other key', pushSendKey(base) !== pushSendKey({ ...base, targetAudience: 'players' }));
t('other city ⇒ other key', pushSendKey({ ...base, target: 'city', cityId: 1 }) !== pushSendKey({ ...base, target: 'city', cityId: 2 }));
t('ids order-free', pushSendKey({ ...base, target: 'specific', targetIds: [3, 1, 2] }) === pushSendKey({ ...base, target: 'specific', targetIds: [1, 2, 3, 3] }));
t('players vs staff ids differ', pushSendKey({ ...base, targetIds: [26] }) !== pushSendKey({ ...base, staffIds: [26] }));
t('default audience = players', pushSendKey({ title: 'a', body: 'b' }) === pushSendKey({ title: 'a', body: 'b', targetAudience: 'players' }));

// ── الحجز ──
__resetPushGuard();
const k = pushSendKey(base), now = 1_000_000;
t('first claim ok', claimPushSend(k, now).ok === true);
const second = claimPushSend(k, now + 60_000);
t('second within window refused', second.ok === false && (second as any).agoMs === 60_000 && (second as any).leftMs === PUSH_DUP_WINDOW_MS - 60_000);
t('other key still ok', claimPushSend(pushSendKey({ ...base, body: 'غير' }), now + 60_000).ok === true);
t('after window ok again', claimPushSend(k, now + PUSH_DUP_WINDOW_MS).ok === true);
t('refused again right after', claimPushSend(k, now + PUSH_DUP_WINDOW_MS + 1).ok === false);

// ── النصّ ──
const m1 = duplicateMessage(20_000, PUSH_DUP_WINDOW_MS - 20_000);
t('msg <1min', m1.includes('قبل أقلّ من دقيقة') && m1.includes('١٠ دقائق'));
const m2 = duplicateMessage(3 * 60_000, 7 * 60_000);
t('msg 3 min ago, wait 7', m2.includes('قبل ٣ دقائق') && m2.includes('انتظر ٧ دقائق'));
t('msg 2 = دقيقتين', duplicateMessage(2 * 60_000, 8 * 60_000).includes('قبل دقيقتين'));
t('msg no latin digits', !/[0-9]/.test(m2));

// ── أحدث الأجهزة ──
const wp = (ep: string, k2 = 'k') => `WEBPUSH::${JSON.stringify({ endpoint: `https://web.push.apple.com/${ep}`, keys: { p256dh: k2 } })}`;
const rows = Array.from({ length: 285 }, (_, i) => ({ token: wp(`e${i}`), createdAt: new Date(2026, 9, 25, 0, i) }));
const pick = latestDevices(rows);
t('285 ⇒ 5', pick.length === STAFF_DEVICES_MAX);
t('newest first', pick[0].token === rows[284].token && pick[4].token === rows[280].token);
t('same endpoint twice ⇒ once', latestDevices([{ token: wp('a', 'k1'), createdAt: new Date(2) }, { token: wp('a', 'k2'), createdAt: new Date(1) }]).length === 1);
t('same endpoint keeps newest', latestDevices([{ token: wp('a', 'old'), createdAt: new Date(1) }, { token: wp('a', 'new'), createdAt: new Date(2) }])[0].token.includes('new'));
const mixed = [...rows.slice(0, 8), ...Array.from({ length: 8 }, (_, i) => ({ token: `fcm${i}`, createdAt: new Date(2026, 0, 1, 0, i) }))];
const pm = latestDevices(mixed);
t('5 per kind', pm.filter(r => r.token.startsWith('WEBPUSH::')).length === 5 && pm.filter(r => !r.token.startsWith('WEBPUSH::')).length === 5);
t('bad json token kept', latestDevices([{ token: 'WEBPUSH::{bad', createdAt: null }]).length === 1);
t('input not mutated', rows[0].token === wp('e0'));

// ── التوصيل ──
const route = fs.readFileSync('src/routes/staff-notification.routes.ts', 'utf8');
const fcm = fs.readFileSync('src/services/fcm.service.ts', 'utf8');
const page = fs.readFileSync('../frontend/src/app/admin/notifications/page.tsx', 'utf8');
t('route: 409 DUPLICATE_PUSH', /status\(409\)[\s\S]{0,80}DUPLICATE_PUSH/.test(route));
t('route: background send', /setImmediate\(/.test(route) && /queued: true/.test(route));
t('route: claim after counting, before responding', route.indexOf('claimPushSend(') > route.indexOf('sentCount += ids.length') && route.indexOf('claimPushSend(') < route.indexOf('queued: true'));
t('route: force bypass', /req\.body\.force !== true/.test(route));
t('route: staffIds separate', /req\.body\.staffIds/.test(route) && /sendPushToStaff\(id,/.test(route));
t('route: no staff loop await before response', !/for \(const s of allStaff\)/.test(route));
t('fcm: latestDevices used', /latestDevices\(allTokens\)/.test(fcm));
t('fcm: no token delete for trimming', !/latestDevices[\s\S]{0,200}db\.delete/.test(fcm));
t('page: staffIds sent', /staffIds,/.test(page) && /targetIds: playerIds/.test(page));
t('page: test button force', /force: true/.test(page));
t('page: queued message', /لا تضغط مرّة ثانية/.test(page));

console.log(`\n${fail ? '❌' : '✅'} push-send-guard: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
