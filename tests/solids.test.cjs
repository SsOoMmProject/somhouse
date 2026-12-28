'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {foodsOf, firsts, check} = require('../features/solids.js');
const {browser, family} = require('./helpers/browser.cjs');

const NOW = '2026-12-25T14:00';
const meal = (id, at, foods, over = {}) => ({id, at, foods, by: 'family1', ...over});
const stamp = minutesAgo => { const d = new Date(Date.now() - minutesAgo * 60000), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const open = async (items = null, page = 'solids') => {
 const server = family();
 if (items) server.settings = {children: [], features: {solids: items}};
 const b = browser({features: {solids: 'home'}, modules: ['solids'], server});
 await b.login();
 view(b, page);
 return b;
};
const view = (b, page) => { b.context.location.hash = '#' + page; b.eval('recordDays=100000;route()'); return b.get('#content').innerHTML; };
const tap = (b, dataset) => b.eval(`SomhouseFeatures.click({dataset:${JSON.stringify(dataset)}})`);
const type = (b, field, value) => b.events.get('input')({target: {dataset: {solids: field}, value}});
const stored = b => b.server.settings?.features?.solids || [];

test('ingredients are split, cleaned and listed once', () => {
 assert.deepEqual(foodsOf(' 쌀미음,소고기 / 애호박 · 쌀 미음\n당근'), ['쌀미음', '소고기', '애호박', '당근']);
 assert.deepEqual(foodsOf(' , , '), []);
 assert.equal(foodsOf(Array.from({length: 30}, (_, i) => '재료' + i).join(',')).length, 12);
});

test('the first day of each ingredient is found whatever order the meals were written in', () => {
 const list = [meal('b', '2026-12-24T10:00', ['쌀미음', '소고기']), meal('a', '2026-12-20T10:00', ['쌀 미음']), meal('c', '2026-12-25T10:00', ['소고기']), {id: 'junk'}];
 assert.deepEqual(firsts(list).map(x => [x.food, x.at.slice(0, 10), x.id, x.times]), [['소고기', '2026-12-24', 'b', 2], ['쌀 미음', '2026-12-20', 'a', 2]]);
});

test('something eaten and a real time are needed', () => {
 assert.match(check({foods: ' ', at: NOW}, NOW), /먹은 것/);
 assert.match(check({foods: '쌀미음', at: ''}, NOW), /시각/);
 assert.match(check({foods: '쌀미음', at: '2026-12-25T18:00'}, NOW), /늦은 시각/);
 assert.equal(check({foods: '쌀미음', at: NOW}, NOW), '');
});

test('a meal is saved, a new ingredient is named, and it joins the daily list', async () => {
 const b = await open([meal('a', stamp(3000), ['쌀미음'])]);
 type(b, 'foods', '쌀미음, 소고기'); type(b, 'amount', '50g');
 await tap(b, {solidsMood: '잘 먹음'});
 assert.match(b.get('#content').innerHTML, /value="쌀미음, 소고기"/, 'typing survives choosing how it went');
 await tap(b, {solidsSave: '1'});
 const saved = stored(b).at(-1);
 assert.deepEqual([saved.foods, saved.amount, saved.mood, saved.by], [['쌀미음', '소고기'], '50g', '잘 먹음', 'family1']);
 assert.match(b.get('#content').innerHTML, /처음 먹은 재료: 소고기/);
 assert.match(b.get('#content').innerHTML, /처음: 소고기/);
 assert.match(b.get('#content').innerHTML, /먹어 본 재료 2가지/);
 assert.match(view(b, 'records'), /🥣 쌀미음, 소고기 · 50g · 잘 먹음/);
 assert.match(view(b, 'home'), /마지막 이유식[\s\S]*최근 3일 안에 처음 먹은 재료[\s\S]*소고기/);
});

test('a meal can be copied and saved again with the time set to now', async () => {
 const old = meal('a', stamp(1500), ['쌀미음', '당근'], {amount: '40g', mood: '보통', memo: '볼이 조금 빨개짐'}), b = await open([old]);
 await tap(b, {solidsAgain: 'a'});
 assert.equal(stored(b).length, 1, 'copying alone saves nothing');
 await tap(b, {solidsSave: '1'});
 const saved = stored(b).at(-1);
 assert.deepEqual([saved.foods, saved.amount, saved.mood, saved.memo], [old.foods, '40g', undefined, undefined], 'how it went and what was seen belong to that meal');
 assert.ok(saved.at > old.at);
});

test('text is shown as text, nothing is judged, and an entry can be removed', async () => {
 const b = await open([meal('a', stamp(100), ['<img src=x>'], {memo: '<b>두드러기'})]);
 const html = b.get('#content').innerHTML;
 assert.doesNotMatch(html, /<img src=x>|<b>두드러기/);
 assert.doesNotMatch(html, /알레르기 의심|알레르기예요|위험|먹이지 마세요/);
 await tap(b, {solidsRemove: 'a'});
 assert.equal(stored(b).length, 0);
});
