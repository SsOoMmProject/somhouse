'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {cleanAmount, buttonOf, sorted, same} = require('../features/quickshare.js');
const {browser, family} = require('./helpers/browser.cjs');

const feed = (date, category = '분유', amount = '120ml') => ({id: 'f' + date, type: 'feeding', date, category, amount, memo: ''});
const button = (id, order, over = {}) => ({id, order, type: 'feeding', category: '분유', amount: '120ml', ...over});
const open = async (features = null, records = []) => {
 const server = {...family(), data: {records, schedule: [], shopping: []}};
 if (features) server.settings = {children: [], features: {quickshare: features}};
 const b = browser({features: {quickshare: 'home'}, modules: ['quickshare'], server});
 await b.login();
 return b;
};
const home = b => { b.eval("page='home';render()"); return b.get('#content').innerHTML; };
const tap = (b, dataset) => b.eval(`SomhouseFeatures.click({dataset:${JSON.stringify(dataset)}})`);
const stored = b => b.server.settings?.features?.quickshare || [];
const type = (b, value) => b.events.get('input')({target: {dataset: {qsAmount: '1'}, value}});

test('amounts: a bare number is ml for formula and needs a unit for breast milk', () => {
 assert.equal(cleanAmount('분유', '120'), '120ml');
 assert.equal(cleanAmount('분유', ' 120 ML '), '120ml');
 assert.equal(cleanAmount('모유', '15'), '');
 assert.equal(cleanAmount('모유', '15 분'), '15분');
 for (const bad of ['', '0', '많이', '-5', '<b>', '120병']) assert.equal(cleanAmount('분유', bad), '', bad);
});

test('only buttons that can really be recorded are shown, in order', () => {
 assert.equal(buttonOf({id: 'a', type: 'hospital', category: '분유'}), null);
 assert.equal(buttonOf({id: 'a', type: 'diaper', category: '분유'}), null);
 assert.equal(buttonOf({id: 'a', type: 'feeding', category: '분유', amount: 'x'}), null);
 assert.deepEqual(sorted([button('b', 2), {junk: true}, button('a', 1), button('c', 2)]).map(x => x.id), ['a', 'b', 'c']);
 assert.ok(same(button('a', 1), button('b', 2)));
});

test('with no button yet, home keeps the recent feedings and offers to make one', async () => {
 const b = await open(null, [feed('2026-11-20T09:00')]);
 const html = home(b);
 assert.match(html, /가족 빠른 버튼 만들기/);
 assert.match(html, /최근 수유 다시 기록/);
});

test('a button made on one phone is on the other phone and records with one tap', async () => {
 const b = await open(null, [feed('2026-11-20T09:00')]);
 await tap(b, {qs: 'open'});
 type(b, '140');
 await tap(b, {qsAdd: '1'});
 assert.deepEqual(stored(b).map(x => [x.type, x.category, x.amount]), [['feeding', '분유', '140ml']]);
 const other = browser({features: {quickshare: 'home'}, modules: ['quickshare'], server: b.server});
 await other.login('family2');
 const html = home(other);
 assert.match(html, /data-qs-tap="[^"]+">🍼 분유 140ml</);
 assert.doesNotMatch(html, /최근 수유 다시 기록/, 'one row of buttons, not two');
 await tap(other, {qsTap: stored(b)[0].id});
 const saved = other.server.data.records.at(-1);
 assert.deepEqual([saved.type, saved.category, saved.amount, saved.memo], ['feeding', '분유', '140ml', '']);
 assert.match(other.get('#toast').innerHTML, /분유 140ml 저장했어요[\s\S]*되돌리기/);
});

test('a diaper button records a diaper', async () => {
 const b = await open([button('d', 1, {type: 'diaper', category: '대변', amount: undefined})]);
 assert.match(home(b), /💩 기저귀 대변/);
 await tap(b, {qsTap: 'd'});
 const saved = b.server.data.records.at(-1);
 assert.deepEqual([saved.type, saved.category, 'amount' in saved], ['diaper', '대변', false]);
});

test('a wrong amount, a repeat and a ninth button are refused with a reason', async () => {
 const b = await open([button('a', 1)]);
 await tap(b, {qs: 'open'});
 type(b, '많이'); await tap(b, {qsAdd: '1'});
 assert.match(home(b), /양을 숫자로 적어 주세요/);
 type(b, '120'); await tap(b, {qsAdd: '1'});
 assert.match(home(b), /이미 있는 버튼이에요/);
 await tap(b, {qsCategory: '모유'}); type(b, '15'); await tap(b, {qsAdd: '1'});
 assert.match(home(b), /단위까지 적어 주세요/);
 assert.equal(stored(b).length, 1);
 const full = await open(Array.from({length: 8}, (_, i) => button('b' + i, i + 1, {amount: `${100 + i}ml`})));
 await tap(full, {qs: 'open'});
 assert.match(home(full), /8개까지 만들 수 있어요/);
 assert.doesNotMatch(home(full), /data-qs-add/);
});

test('frequent feedings are offered, and a button can be moved and removed', async () => {
 const b = await open([button('a', 1), button('b', 1, {amount: '90ml'})], [feed('2026-11-20T09:00', '분유', '160ml'), feed('2026-11-20T12:00')]);
 await tap(b, {qs: 'open'});
 assert.match(home(b), /data-qs-idea="분유:160ml"/);
 assert.doesNotMatch(home(b), /data-qs-idea="분유:120ml"/, 'already a button');
 await tap(b, {qsMove: 'b:-1'});
 assert.deepEqual(sorted(stored(b)).map(x => x.id), ['b', 'a']);
 await tap(b, {qsRemove: 'a'});
 assert.deepEqual(stored(b).map(x => x.id), ['b']);
});

test('the guest sees no family buttons', async () => {
 const b = browser({features: {quickshare: 'all'}, modules: ['quickshare'], server: {...family(), readOnly: true}});
 await b.login('guest');
 assert.doesNotMatch(home(b), /빠른 버튼/);
});
