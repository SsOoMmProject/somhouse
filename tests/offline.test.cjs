'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {browser, family} = require('./helpers/browser.cjs');

const QUEUE = 'somhouse-offline-queue-v1', COPY = 'somhouse-offline-copy-v1';
const feed = (id, date = '2026-11-20T09:00', amount = '120ml') => ({id, type: 'feeding', date, category: '분유', amount, memo: ''});
const open = (over = {}) => browser({features: {offline: 'all'}, modules: ['offline'], ...over});
const queued = b => JSON.parse(b.local.get(QUEUE) || '{}');
const count = b => Object.values(queued(b)).flat().filter(x => !x.rejected).length;
const down = b => b.fail(Error('network down')), up = b => { b.server.failure = null; };
const ids = b => JSON.parse(b.eval('JSON.stringify(data.records.map(x=>x.id))'));
async function change(b, item) { return b.eval(`changeItem('records',${JSON.stringify(item)})`); }

test('with the feature off a failed save is still an error', async () => {
 const b = browser();
 await b.login(); down(b);
 assert.equal(await change(b, feed('a')), false);
 assert.equal(b.local.has(QUEUE), false);
});

test('while connected a save goes straight to the server', async () => {
 const b = open();
 await b.login();
 assert.equal(await change(b, feed('a')), true);
 assert.equal(count(b), 0);
 assert.deepEqual(b.server.data.records.map(x => x.id), ['a']);
});

test('with no connection a save stays on the device, shows at once and is sent later', async () => {
 const b = open();
 await b.login(); down(b);
 assert.equal(await change(b, feed('a')), true);
 assert.equal(b.alerts.length, 0);
 assert.deepEqual(ids(b), ['a']);
 assert.equal(count(b), 1);
 assert.equal(b.server.data.records.length, 0);
 b.eval("page='home';render()");
 assert.match(b.get('#content').innerHTML, /기록 1건은 연결되면 자동으로 보내요/);
 up(b);
 await b.eval('refreshShared(true)');
 assert.equal(count(b), 0);
 assert.deepEqual(b.server.data.records.map(x => x.id), ['a']);
 assert.deepEqual(ids(b), ['a']);
 b.eval("page='home';render()");
 assert.doesNotMatch(b.get('#content').innerHTML, /연결되면 자동으로/);
});

test('changes keep their order, and a later edit or delete of the same record replaces the earlier one', async () => {
 const b = open();
 await b.login(); down(b);
 await change(b, feed('a')); await change(b, feed('b', '2026-11-20T10:00')); await change(b, feed('a', '2026-11-20T09:00', '150ml'));
 await b.eval("changeItem('records',{id:'b'},true)");
 assert.deepEqual(ids(b), ['a']);
 assert.equal(JSON.parse(b.eval("JSON.stringify(data.records[0].amount)")), '150ml');
 assert.equal(count(b), 1, 'b was made and removed here without being sent, so there is nothing to tell the server');
 up(b);
 await b.eval('refreshShared(true)');
 assert.deepEqual(b.server.data.records.map(x => [x.id, x.amount]), [['a', '150ml']]);
 assert.equal(count(b), 0);
});

test('records waiting on this device stay on screen when other changes arrive', async () => {
 const server = {...family(), data: {records: [feed('old', '2026-11-19T08:00')], schedule: [], shopping: []}};
 const b = open({server});
 await b.login(); down(b);
 await change(b, feed('mine', '2026-11-20T09:00'));
 // A second phone saved something; this phone's send fails only for writes.
 server.data.records.push(feed('other', '2026-11-20T08:00'));
 b.server.failure = null;
 const original = b.context.fetch;
 b.context.fetch = async (url, options) => { if (options.method === 'PUT') throw Error('write failed'); return original(url, options); };
 await b.eval('refreshShared(true)');
 assert.deepEqual(ids(b).sort(), ['mine', 'old', 'other']);
 assert.equal(count(b), 1);
});

test('a record the server refuses is set aside and does not block the rest', async () => {
 const b = open();
 await b.login(); down(b);
 await change(b, feed('bad')); await change(b, feed('good', '2026-11-20T10:00'));
 up(b);
 const original = b.context.fetch;
 b.context.fetch = async (url, options) => url.includes('/bad')
  ? {ok: false, status: 400, json: async () => ({error: '기록의 필수 항목을 확인해 주세요.'})} : original(url, options);
 await b.eval('refreshShared(true)');
 assert.deepEqual(b.server.data.records.map(x => x.id), ['good']);
 assert.equal(count(b), 0);
 assert.deepEqual(ids(b), ['good'], 'a refused record is not shown as saved');
 b.eval("page='home';render()");
 const html = b.get('#content').innerHTML, key = html.match(/data-offline-drop="([^"]+)"/)[1];
 assert.match(html, /서버가 받지 않은 기록/);
 assert.equal(await b.eval(`SomhouseFeatures.click({dataset:{offlineDrop:${JSON.stringify(key)}}})`), true);
 assert.equal(Object.keys(queued(b)).length, 0);
});

test('a server error keeps the save for later instead of losing it', async () => {
 const b = open();
 await b.login();
 const original = b.context.fetch;
 b.context.fetch = async (url, options) => options.method === 'PUT'
  ? {ok: false, status: 503, json: async () => ({error: '저장소에 접근하지 못했습니다.'})} : original(url, options);
 assert.equal(await change(b, feed('a')), true);
 assert.equal(count(b), 1);
 b.context.fetch = original;
 await b.eval('refreshShared(true)');
 assert.deepEqual(b.server.data.records.map(x => x.id), ['a']);
});

test('a refused save is an error right away, not queued', async () => {
 const b = open();
 await b.login();
 const original = b.context.fetch;
 b.context.fetch = async (url, options) => options.method === 'PUT'
  ? {ok: false, status: 400, json: async () => ({error: '기록의 필수 항목을 확인해 주세요.'})} : original(url, options);
 assert.equal(await change(b, feed('a')), false);
 assert.equal(count(b), 0);
 assert.deepEqual(ids(b), []);
});

test('a feeding saved offline ends the open sleep on screen, as the server will', async () => {
 const sleep = {id: 's', type: 'sleep', date: '2026-11-20T07:00', end: '', category: '낮잠', memo: ''};
 const b = open({server: {...family(), data: {records: [sleep], schedule: [], shopping: []}}});
 await b.login(); down(b);
 await change(b, feed('a', '2026-11-20T08:30'));
 assert.equal(b.eval("data.records.find(x=>x.id==='s').end"), '2026-11-20T08:30');
 assert.equal(b.server.data.records[0].end, '', 'the server is told only the feeding');
});

test('with no connection the screen opens from the last copy, and logout removes it', async () => {
 const local = new Map(), server = {...family(), data: {records: [feed('kept')], schedule: [], shopping: []}};
 const first = open({local, server});
 await first.login();
 assert.ok(local.has(COPY));
 const session = JSON.parse(first.local.get('somhouse-session-v1'));
 const second = open({local, session, server: {...family(), failure: Error('network down')}});
 await settle(second);
 assert.equal(second.eval('sharedReady'), true);
 assert.deepEqual(ids(second), ['kept']);
 second.server.failure = null;
 second.server.data = clone(server.data);
 await second.eval('shared.logout()');
 assert.equal(local.has(COPY), false);
});
function clone(x) { return JSON.parse(JSON.stringify(x)); }
// A page opened with a saved session starts loading before the feature file arrives; let that finish, then load through it.
async function settle(b) { await b.eval('refreshTask'); await b.settle(); await b.eval('refreshTask'); await b.eval('refreshShared(true)'); }

test('unsent saves survive a reload and belong to the account that made them', async () => {
 const local = new Map(), server = family();
 const first = open({local, server});
 await first.login('family1'); down(first);
 await change(first, feed('a'));
 const saved = local.get('somhouse-session-v1');
 server.failure = null;
 local.delete('somhouse-session-v1');
 const other = open({local, session: {...JSON.parse(saved), username: 'family2', token: 'other'}, server});
 await settle(other);
 assert.equal(other.eval('shared.username'), 'family2');
 assert.equal(server.data.records.length, 0, "another account must not send this account's saves");
 local.set('somhouse-session-v1', saved);
 const again = open({local, server});
 await settle(again);
 assert.deepEqual(server.data.records.map(x => x.id), ['a']);
});

test('the guest never queues anything', async () => {
 const b = open({server: {...family(), readOnly: true}});
 await b.login('guest'); down(b);
 assert.equal(await change(b, feed('a')), false);
 assert.equal(b.local.has(QUEUE), false);
});

const show = (b, page = 'home') => { b.eval(`recordDays=100000;page='${page}';render()`); return b.get('#content').innerHTML; };
const withRecord = record => ({...family(), data: {records: [record], schedule: [], shopping: []}});
const tap = (b, dataset) => b.eval(`SomhouseFeatures.click({dataset:${JSON.stringify(dataset)}})`);

test('a record still on this device says so beside itself, and stops once it is sent', async () => {
 const b = open({server: withRecord(feed('old', '2026-11-20T06:00'))});
 await b.login(); down(b);
 await change(b, feed('a'));
 const html = show(b, 'records');
 assert.equal(html.match(/전송 대기/g).length, 1);
 assert.match(html, /120ml<\/strong> <span class="badge warn">📴 전송 대기[\s\S]*09:00/);
 up(b); await b.eval('refreshShared(true)');
 assert.doesNotMatch(show(b, 'records'), /전송 대기/);
});

test('a change made offline never overwrites what another phone changed meanwhile', async () => {
 const b = open({server: withRecord(feed('a', '2026-11-20T09:00', '120ml'))});
 await b.login(); down(b);
 await change(b, feed('a', '2026-11-20T09:00', '150ml'));
 b.server.data.records[0].amount = '90ml';  // the other phone, while this one was offline
 up(b); await b.eval('refreshShared(true)');
 assert.equal(b.server.data.records[0].amount, '90ml', 'nothing is overwritten');
 assert.equal(b.eval('data.records[0].amount'), '90ml');
 const html = show(b);
 assert.match(html, /다른 휴대폰에서도 바뀐 기록이에요[\s\S]*이 휴대폰: [\s\S]*150ml[\s\S]*지금 기록: [\s\S]*90ml/);
 assert.match(show(b, 'records'), /확인 필요/);
 await tap(b, {offlineMine: 'records/a'});
 assert.equal(b.server.data.records[0].amount, '150ml', 'a person chose this version');
 assert.doesNotMatch(show(b), /다른 휴대폰에서도/);
 assert.equal(Object.keys(queued(b)).length, 0);
});

test('keeping the other version drops only this change', async () => {
 const b = open({server: withRecord(feed('a'))});
 await b.login(); down(b);
 await b.eval("changeItem('records',{id:'a'},true)");
 assert.deepEqual(ids(b), []);
 b.server.data.records[0].amount = '90ml';
 up(b); await b.eval('refreshShared(true)');
 assert.deepEqual(ids(b), ['a'], 'a delete does not remove a record someone else just corrected');
 assert.match(show(b), /이 휴대폰: 삭제/);
 await tap(b, {offlineTheirs: 'records/a'});
 assert.equal(b.server.data.records[0].amount, '90ml');
 assert.equal(Object.keys(queued(b)).length, 0);
});

test('an edit of a record another phone deleted asks instead of bringing it back', async () => {
 const b = open({server: withRecord(feed('a'))});
 await b.login(); down(b);
 await change(b, feed('a', '2026-11-20T09:00', '150ml'));
 b.server.data.records = [];
 up(b); await b.eval('refreshShared(true)');
 assert.deepEqual(b.server.data.records, []);
 assert.match(show(b), /지금 기록: 삭제됨/);
 await tap(b, {offlineMine: 'records/a'});
 assert.equal(b.server.data.records[0].amount, '150ml');
});

test('a save whose reply was lost is not mistaken for a change by someone else', async () => {
 const b = open({server: withRecord(feed('a'))});
 await b.login();
 const original = b.context.fetch;
 // The server stores it, but the reply never arrives.
 b.context.fetch = async (url, options) => { const reply = await original(url, options); if (options.method === 'PUT') throw Error('reply lost'); return reply; };
 await change(b, feed('a', '2026-11-20T09:00', '150ml'));
 assert.equal(b.server.data.records[0].amount, '150ml');
 assert.equal(count(b), 1);
 await change(b, feed('a', '2026-11-20T09:00', '160ml'));  // corrected again before it is known to have arrived
 b.context.fetch = original;
 await b.eval('refreshShared(true)');
 assert.equal(b.server.data.records[0].amount, '160ml');
 assert.equal(Object.keys(queued(b)).length, 0);
 assert.doesNotMatch(show(b), /다른 휴대폰에서도/);
});

test("this device's own feeding ending a sleep is not mistaken for a change by someone else", async () => {
 const sleep = {id: 's', type: 'sleep', date: '2026-11-20T07:00', end: '', category: '낮잠', memo: ''};
 const b = open({server: withRecord(sleep)});
 await b.login(); down(b);
 await change(b, feed('a', '2026-11-20T08:30'));
 await change(b, {...sleep, end: '2026-11-20T08:20'});
 // As sleep_wake.py does: a feeding ends the open sleep.
 const original = b.context.fetch; b.server.failure = null;
 b.context.fetch = async (url, options) => {
  const reply = await original(url, options);
  if (options.method === 'PUT' && url.endsWith('/a')) { b.server.data.records.find(x => x.id === 's').end = '2026-11-20T08:30'; return {ok: true, status: 200, json: async () => ({data: clone(b.server.data)})}; }
  return reply;
 };
 await b.eval('refreshShared(true)');
 assert.equal(b.server.data.records.find(x => x.id === 's').end, '2026-11-20T08:20');
 assert.equal(Object.keys(queued(b)).length, 0);
});

test('a save does not hang on a read that is stuck, and stays on screen when that read ends', async () => {
 const b = open();
 await b.login();
 let finish; b.context.held = new Promise(resolve => { finish = resolve; });
 b.eval('refreshTask=held');
 const started = Date.now();
 assert.equal(await change(b, feed('a')), true);
 assert.ok(Date.now() - started < 2500, 'about a second, not the length of the stuck read');
 assert.deepEqual(ids(b), ['a']);
 assert.equal(count(b), 1);
 finish(); b.eval('refreshTask=null');
 await b.eval('refreshShared(true)');
 assert.deepEqual(b.server.data.records.map(x => x.id), ['a']);
 assert.equal(count(b), 0);
});

test('the saved app keeps one copy per file, so an offline start never mixes two versions', async () => {
 const vm = require('node:vm'), fs = require('node:fs'), store = new Map(), handlers = {}, base = 'https://example.test/app/';
 const cache = {add: async r => { store.set(new URL(r.url || r, base).href, `install ${r.url || r}`); }, put: async (key, response) => { store.set(String(key), response.body); }};
 class Request { constructor(path) { this.url = new URL(path, base).href; this.method = 'GET'; } }
 let online = true, version = 1;
 const context = {URL, Request, Response: {error: () => 'error'}, setTimeout, clearTimeout, Promise, console,
  caches: {open: async () => cache, match: async key => store.get(String(key)), keys: async () => []},
  fetch: async r => { if (!online) throw Error('offline'); const body = `v${version} ${new URL(r.url).pathname.split('/').pop() || 'page'}`; return {ok: true, type: 'basic', body, clone() { return {body}; }}; }};
 context.self = {location: {href: base + 'sw.js'}, skipWaiting() {}, clients: {claim() {}}, addEventListener: (name, fn) => { handlers[name] = fn; }};
 vm.runInNewContext(fs.readFileSync(require.resolve('../sw.js'), 'utf8'), context);
 const ask = async (path, mode = 'no-cors') => { const waits = []; let answer; handlers.fetch({request: {url: new URL(path, base).href, method: 'GET', mode}, respondWith: x => { answer = x; }, waitUntil: x => waits.push(x)}); const got = await answer; await Promise.all(waits); return got?.body ?? got; };
 const installs = []; handlers.install({waitUntil: x => installs.push(x)}); await Promise.all(installs);
 assert.equal(await ask('./', 'navigate'), 'v1 page');
 await ask('app.js?v=one');
 version = 2;
 await ask('./', 'navigate'); await ask('app.js?v=two');
 online = false;
 assert.equal(await ask('./', 'navigate'), 'v2 page');
 assert.equal(await ask('app.js?v=two'), 'v2 app.js');
 assert.equal([...store.keys()].filter(x => x.includes('app.js')).length, 1);
 assert.equal([...store.keys()].some(x => x.includes('?')), false);
});
