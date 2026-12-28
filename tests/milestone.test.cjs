'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {browser, family} = require('./helpers/browser.cjs');

function open(server = family()) {
 return browser({features: {milestone: 'all'}, modules: ['milestone'], server});
}
const click = (b, dataset) => b.events.get('click')({target: {closest: () => ({dataset})}});
const submit = b => b.get('#form').onsubmit({preventDefault() {}, target: b.get('#form')});
function show(b) { b.context.location.hash = '#milestone'; b.eval('route()'); return b.get('#content').innerHTML; }
const first = (id, date, title, memo = '') => ({id, type: 'milestone', date, title, memo});

test('tapping 뒤집기, picking a day and saving puts it on the list with a ✓', async () => {
 const b = open();
 await b.login();
 let html = show(b);
 for (const name of ['첫 미소', '뒤집기', '혼자 앉기', '기어가기', '첫 걸음', '첫 이']) assert.match(html, new RegExp(`data-milestone-pick="${name}">${name}<`));
 assert.match(html, /아직 기록이 없어요/);
 await click(b, {milestonePick: '뒤집기'});
 assert.equal(b.get('#dialog').open, true);
 assert.match(b.get('#formtitle').textContent, /추가 · 처음 해낸 날/);
 assert.match(b.get('#fields').innerHTML, /name="date" type="date" value="\d{4}-\d{2}-\d{2}"/, 'a day, with no time');
 assert.match(b.get('#fields').innerHTML, /name="title" type="text" value="뒤집기"/);
 b.get('#form').values = {date: '2026-11-02', title: '뒤집기', memo: ''};
 await submit(b);
 assert.deepEqual(b.server.data.records.map(x => [x.type, x.date, x.title]), [['milestone', '2026-11-02', '뒤집기']]);
 html = b.get('#content').innerHTML;
 assert.match(html, /🌟 뒤집기<\/strong><p>2026-11-02/);
 assert.match(html, />✓ 뒤집기</);
 assert.doesNotMatch(html, /data-milestone-pick="뒤집기"/);
 assert.match(html, /data-milestone-pick="첫 미소"/, 'names not yet recorded stay plain');
});

test('a name of one\'s own can be typed', async () => {
 const b = open();
 await b.login();
 show(b);
 await click(b, {milestonePick: ''});
 assert.match(b.get('#fields').innerHTML, /name="title" type="text" value=""/);
 b.get('#form').values = {date: '2026-12-01', title: '<처음> 엄마 소리', memo: ''};
 await submit(b);
 assert.match(b.get('#content').innerHTML, /🌟 &lt;처음&gt; 엄마 소리/);
});

test('the list is in date order and shows the day of life when the birth day is known, with no age norms', async () => {
 const server = family();
 server.data.records.push(first('b', '2026-11-08', '뒤집기', '거실에서'), first('a', '2026-08-01', '첫 미소'));
 server.settings = {children: [], features: {profile: [{id: 'p', name: '솜이', birth: '2026-08-01'}]}};
 const b = open(server);
 await b.login();
 const html = show(b);
 assert.match(html, /🌟 첫 미소<\/strong><p>2026-08-01 · 생후 1일째[\s\S]*🌟 뒤집기<\/strong><p>2026-11-08 · 생후 100일째<br>거실에서/);
 assert.match(html, /솜이 2026-08-01/);
 assert.doesNotMatch(html, /개월|늦|빠르|기준|평균|정상|발달|권장/);
 await click(b, {action: 'edit', key: 'records', id: 'b'});
 assert.doesNotMatch(b.get('#fields').innerHTML + b.get('#formtitle').textContent, /개월|늦|빠르|기준|평균|정상|발달|권장/);
});

test('without a birth day there is no day count, only a way to add it', async () => {
 const server = family();
 server.data.records.push(first('a', '2026-08-01', '첫 미소'));
 const b = open(server);
 await b.login();
 let html = show(b);
 assert.doesNotMatch(html, /생후 \d/);
 assert.match(html, /data-milestone="profile"/);
 await click(b, {milestone: 'profile'});
 html = b.get('#content').innerHTML;
 assert.match(html, /id="fx-birth"/);
});

test('tapping a record lets the day be changed or the record removed', async () => {
 const server = family();
 server.data.records.push(first('b', '2026-11-08', '뒤집기'));
 const b = open(server);
 await b.login();
 show(b);
 await click(b, {action: 'edit', key: 'records', id: 'b'});
 assert.match(b.get('#formtitle').textContent, /수정 · 처음 해낸 날/);
 assert.equal(b.get('#delete-item').hidden, false);
 assert.match(b.get('#fields').innerHTML, /name="date" type="date" value="2026-11-08"/);
 b.get('#form').values = {date: '2026-11-10', title: '뒤집기', memo: ''};
 await submit(b);
 assert.deepEqual(b.server.data.records.map(x => [x.id, x.date]), [['b', '2026-11-10']]);
 assert.match(b.get('#content').innerHTML, /2026-11-10/);
 await click(b, {action: 'edit', key: 'records', id: 'b'});
 await b.get('#delete-item').onclick();
 assert.deepEqual(b.server.data.records, []);
 assert.match(b.get('#content').innerHTML, /data-milestone-pick="뒤집기"/, 'the ✓ goes away with the record');
});

test('a tappable record is read by its own words, not one fixed sentence', async () => {
 const server = family();
 server.data.records.push(first('b', '2026-11-08', '뒤집기'));
 const b = open(server);
 await b.login();
 const html = show(b);
 assert.match(html, /data-action="edit" data-key="records" data-id="b" role="button" tabindex="0"><strong>🌟 뒤집기/);
 assert.doesNotMatch(html, /aria-label="눌러서/);
});

test('read-only viewers see the list without any way or hint to add, change or remove', async () => {
 const server = family();
 server.readOnly = true;
 server.data.records.push(first('b', '2026-11-08', '뒤집기'));
 const b = open(server);
 await b.login('guest');
 let html = show(b);
 assert.match(html, /<div class="item"><strong>🌟 뒤집기<\/strong><p>2026-11-08/);
 assert.doesNotMatch(html, /data-action="edit"|role="button"|tappable|data-milestone-pick|고치거나 지울/);
 server.data.records.length = 0;
 const empty = open(server);
 await empty.login('guest');
 html = show(empty);
 assert.match(html, /아직 기록이 없어요\./);
 assert.doesNotMatch(html, /위에서 이름을 눌러/);
});

test('a day in the future is refused', async () => {
 const b = open();
 await b.login();
 show(b);
 await click(b, {milestonePick: '첫 걸음'});
 b.get('#form').values = {date: '2999-01-01', title: '첫 걸음', memo: ''};
 await submit(b);
 assert.equal(b.alerts.length, 1);
 assert.equal(b.calls.filter(x => x.options?.method === 'PUT').length, 0);
});

test('firsts also show in the day-by-day records, and the page opens from home', async () => {
 const server = family();
 server.data.records.push(first('b', '2026-11-08', '뒤집기'));
 const b = open(server);
 await b.login();
 assert.equal(b.eval('data.records.length'), 1, 'the app accepts the new kind of record');
 b.eval("recordDays=100000;page='records';render()");
 assert.match(b.get('#content').innerHTML, /🌟 처음 해낸 날 · 뒤집기/);
 b.eval("page='home';render()");
 assert.match(b.get('#content').innerHTML, /data-page="milestone">🌟 처음 해낸 날</);
});
