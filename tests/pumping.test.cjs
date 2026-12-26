'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {totalOf, check, kept, daily} = require('../features/pumping.js');
const {browser, family} = require('./helpers/browser.cjs');

const NOW = '2026-12-25T14:00';
const pack = (id, at, over = {}) => ({id, at, left: '60', right: '50', place: '냉장', by: 'family1', ...over});
const stamp = minutesAgo => { const d = new Date(Date.now() - minutesAgo * 60000), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const open = async (items = null, records = [], page = 'pumping') => {
 const server = {...family(), data: {records, schedule: [], shopping: []}};
 if (items) server.settings = {children: [], features: {pumping: items}};
 const b = browser({features: {pumping: 'home'}, modules: ['pumping'], server});
 await b.login();
 view(b, page);
 return b;
};
const view = (b, page) => { b.context.location.hash = '#' + page; b.eval('recordDays=100000;route()'); return b.get('#content').innerHTML; };
const tap = (b, dataset) => b.eval(`SomhouseFeatures.click({dataset:${JSON.stringify(dataset)}})`);
const fields = (b, values) => { for (const [id, value] of Object.entries(values)) b.get('#' + id).value = value; };
const stored = b => b.server.settings?.features?.pumping || [];

test('one side is enough, nothing is not, and a slip of the finger is caught', () => {
 assert.equal(check({left: '60', right: '', at: NOW}, NOW), '');
 assert.match(check({left: '', right: '', at: NOW}, NOW), /양을 적어/);
 assert.match(check({left: '600', right: '', at: NOW}, NOW), /0~500ml/);
 assert.match(check({left: '-5', right: '20', at: NOW}, NOW), /0~500ml/);
 assert.match(check({left: '육십', right: '', at: NOW}, NOW), /0~500ml/);
 assert.match(check({left: '60', right: '', at: ''}, NOW), /시각/);
 assert.match(check({left: '60', right: '', at: '2026-12-25T15:00'}, NOW), /늦은 시각/);
 assert.equal(totalOf({left: '60.5', right: '50'}), 110.5);
});

test('packs kept are the oldest first; used and unkept ones are out', () => {
 const list = [pack('new', '2026-12-25T08:00'), pack('old', '2026-12-23T08:00', {place: '냉동'}), pack('used', '2026-12-22T08:00', {used: NOW}), pack('none', '2026-12-25T09:00', {place: ''}), {id: 'junk'}];
 assert.deepEqual(kept(list).map(x => x.id), ['old', 'new']);
});

test('the last seven days end today and count every pumping', () => {
 const days = daily([pack('a', '2026-12-25T08:00'), pack('b', '2026-12-25T12:00', {right: ''}), pack('c', '2026-12-19T08:00'), pack('d', '2026-12-18T08:00')], '2026-12-25');
 assert.deepEqual([days.length, days[0].day, days[6].day], [7, '2026-12-19', '2026-12-25']);
 assert.deepEqual([days[6].count, days[6].ml, days[0].ml], [2, 170, 110]);
});

test('a pumping is saved with one tap on where it is kept, and joins the daily list', async () => {
 const b = await open();
 fields(b, {'pump-left': '60', 'pump-right': '45', 'pump-at': stamp(5)});
 await tap(b, {pumpSave: '냉장'});
 assert.deepEqual(stored(b).map(x => [x.left, x.right, x.place, x.by]), [['60', '45', '냉장', 'family1']]);
 assert.match(b.get('#content').innerHTML, /보관 중 1팩 · 105ml/);
 assert.match(view(b, 'records'), /🥛 유축 · 105ml · 냉장/);
 fields(b, {'pump-left': '', 'pump-right': '', 'pump-at': stamp(5)});
 await tap(b, {pumpSave: '냉장'});
 assert.equal(stored(b).length, 1);
});

test('"먹였어요" records the feeding, takes the pack out, and one undo brings both back', async () => {
 const b = await open([pack('p', stamp(60 * 50))], [], 'home');
 assert.match(b.get('#content').innerHTML, /보관 중인 모유 1팩 · 110ml[\s\S]*2일 전/);
 await tap(b, {pumpFeed: 'p'});
 assert.deepEqual(b.server.data.records.map(x => [x.type, x.category, x.amount]), [['feeding', '모유', '110ml']]);
 assert.match(b.server.data.records[0].memo, /^유축 .*냉장/);
 assert.ok(stored(b)[0].used);
 assert.doesNotMatch(view(b, 'home'), /보관 중인 모유/);
 await b.eval('toastActions[0].run()');
 assert.equal(b.server.data.records.length, 0);
 assert.equal(stored(b)[0].used, undefined);
});

test('if the pack cannot be marked, the feeding is taken back so nothing is counted twice', async () => {
 const b = await open([pack('p', stamp(60))]);
 const original = b.context.fetch;
 b.context.fetch = async (url, options) => url.endsWith('/api/feature-data') ? {ok: false, status: 409, json: async () => ({error: '저장하지 못했어요.'})} : original(url, options);
 await tap(b, {pumpFeed: 'p'});
 assert.equal(b.server.data.records.length, 0);
 assert.equal(stored(b)[0].used, undefined);
});

test('a discarded pack makes no feeding, and the page never says whether milk is still fine', async () => {
 const b = await open([pack('p', stamp(60 * 200))]);
 assert.doesNotMatch(b.get('#content').innerHTML, /상했|유통기한|먹여도 돼|안전|위험/);
 assert.match(b.get('#content').innerHTML, /판단하지 않아요/);
 await tap(b, {pumpDrop: 'p'});
 assert.equal(b.server.data.records.length, 0);
 assert.equal(stored(b)[0].dropped, true);
 assert.match(b.get('#content').innerHTML, /버림/);
});
