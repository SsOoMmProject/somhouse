'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {browser, family} = require('./helpers/browser.cjs');

const clone = value => JSON.parse(JSON.stringify(value));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// A phone with the stopwatch turned on; the fake server keeps the family's one stopwatch like server.py does.
function phone(server) {
 const b = browser({server, features: {stopwatch: 'all'}, modules: ['stopwatch']}), base = b.context.fetch;
 b.context.fetch = async (url, options) => {
  if (!url.endsWith('/api/stopwatch')) return base(url, options);
  const request = JSON.parse(options.body), settings = server.settings ||= {children: []};
  (server.stopwatchCalls ||= []).push(request);
  if (request.action === 'start') {
   if (settings.stopwatch) return {ok: false, status: 409, json: async () => ({error: '이미 재고 있는 스톱워치가 있어요.'})};
   settings.stopwatch = {id: 'w' + server.stopwatchCalls.length, kind: request.kind, start: b.eval('Somhouse.localDateTime()') + ':' + String(new Date().getSeconds()).padStart(2, '0'), by: request.by};
  } else if (settings.stopwatch?.id === request.id) settings.stopwatch = null;
  return {ok: true, json: async () => ({data: clone(server.data), settings: clone(settings)})};
 };
 b.click = dataset => b.events.get('click')({target: {closest: () => ({dataset})}});
 b.home = () => { b.eval("page='home';render()"); return b.get('#content').innerHTML; };
 return b;
}
// Moves the running stopwatch's start back, as if it had been running that long.
function startedAgo(b, seconds) {
 const d = new Date(Date.now() - seconds * 1000), pad = v => String(v).padStart(2, '0');
 const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
 b.server.settings.stopwatch.start = stamp;
 b.eval(`shared.settings.stopwatch.start=${JSON.stringify(stamp)}`);
}
const button = dataset => ({dataset, closest() { return this; }});
async function longPress(b, dataset, held = 0) {
 const target = button(dataset);
 b.events.get('pointerdown')({target, button: 0, clientX: 10, clientY: 10});
 await wait(700);
 for (let i = 0; i < 5; i++) await b.settle();
 if (held) await wait(held);
 b.events.get('pointerup')({target});
 return target;
}

test('holding tummy time starts a stopwatch whose time goes up, and finishing records how long it took', async () => {
 const server = family(), b = phone(server);
 await b.login();
 let html = b.home();
 assert.match(html, /data-activity="터미타임">🐢 터미타임<\/button>[\s\S]*data-sw-start="tummy" aria-label="터미타임 시간 재기">⏱ 터미타임 재기/, 'the activity tile keeps its own buttons and gets a ⏱ one');
 assert.equal(html.match(/>🐢 터미타임<\/button>/g).length, 1, 'one tummy time button, not two');
 assert.match(html, /data-sw-start="sleep"/, 'the sleep tile has its own ⏱ button');
 assert.match(html, /data-sw-start="feeding"/, 'so has the feeding tile');

 await longPress(b, {activity: '터미타임'});
 assert.equal(server.settings.stopwatch.kind, 'tummy');
 assert.equal(server.settings.stopwatch.by, 'family1', 'who started it');
 // The click that follows the long press must not also save a tummy time at once.
 await b.click({activity: '터미타임'});
 assert.equal(server.data.records.length, 0);

 html = b.get('#content').innerHTML;
 const at = text => html.indexOf(text);
 assert.match(html, /🐢 터미타임 재는 중 <b data-sw-clock>0:0\d<\/b>/);
 assert.match(html, /data-sw-stop="finish">끝내기[\s\S]*data-sw-stop="cancel">취소/);
 assert.ok(at('now-card') < at('data-sw-clock') && at('data-sw-clock') < at('data-add="feeding"'), 'shown near the top of home');
 assert.doesNotMatch(html, /data-sw-start=/, 'one stopwatch at a time');

 startedAgo(b, 125);
 b.timers.find(x => String(x.callback).includes('data-sw-clock')).callback();
 assert.match(b.get('[data-sw-clock]').textContent, /^2:0\d$/, 'the time goes up without redrawing');

 await b.click({swStop: 'finish'});
 const saved = server.data.records;
 assert.equal(saved.length, 1);
 assert.deepEqual([saved[0].type, saved[0].category], ['activity', '터미타임']);
 assert.ok(saved[0].end > saved[0].date, 'start and end are both kept');
 assert.match(b.get('#content').innerHTML, /오늘 터미타임 [23]분 · 1회/, 'home adds it to the tummy time of today');
 assert.equal(server.settings.stopwatch, null);
 assert.doesNotMatch(b.get('#content').innerHTML, /재는 중/);
 assert.match(b.get('#toast').innerHTML, /🐢 터미타임 [23]분 저장했어요 \(\d\d:\d\d~\d\d:\d\d\)<\/span><button type="button" class="plain small" data-toast="0">되돌리기/);

 b.eval("recordDays=3;page='records';render()");
 assert.match(b.get('#content').innerHTML, /🐢 활동 · 터미타임 · \d\d:\d\d~\d\d:\d\d \([23]분\)/, 'it joins the day-by-day list');
 await b.click({toast: '0'});
 assert.equal(server.data.records.length, 0, 'undo removes it');
});

test('a stopwatch started on one phone shows on another family phone, which can finish it', async () => {
 const server = family(), one = phone(server), two = phone(server);
 await one.login('family1');
 await two.login('family2');
 two.home();
 one.eval("SomhouseFeatures.setMe('엄마')");
 one.home();
 await one.click({swStart: 'tummy'});
 assert.equal(server.settings.stopwatch.by, '엄마');

 await two.eval('refreshShared(true)');
 let html = two.get('#content').innerHTML;
 assert.match(html, /🐢 터미타임 재는 중/, 'redrawn on the other phone with no record change');
 assert.match(html, /시작 · 엄마/);
 await two.click({swStop: 'finish'});
 assert.equal(server.settings.stopwatch, null);
 assert.deepEqual(server.data.records.map(x => x.category), ['터미타임']);
 assert.equal(two.eval(`Somhouse.sleepMinutes(${JSON.stringify(server.data.records[0])})`), 1, 'under a minute is kept as one minute');

 await one.eval('refreshShared(true)');
 html = one.get('#content').innerHTML;
 assert.doesNotMatch(html, /재는 중/);
 assert.match(html, /data-sw-start="tummy"/);
 // A phone that missed the stop, and the undo after it, must not bring the record back.
 server.data.records.length = 0;
 one.eval("shared.settings={...shared.settings,stopwatch:{id:'w1',kind:'tummy',start:Somhouse.localDateTime()+':00',by:'엄마'}}");
 await one.click({swStop: 'finish'});
 assert.equal(server.data.records.length, 0);
 assert.match(one.get('#connection-status').textContent, /이미 다른 휴대폰에서 끝냈거나 취소했어요/);
});

test('a short tap still saves at once, as before', async () => {
 const server = family(), b = phone(server);
 await b.login();
 b.home();
 const target = button({activity: '놀이'});
 b.events.get('pointerdown')({target, button: 0, clientX: 10, clientY: 10});
 await wait(100);
 b.events.get('pointerup')({target});
 await wait(650);
 assert.equal(server.stopwatchCalls, undefined, 'lifting early is not a long press');
 await b.click({activity: '놀이'});
 const saved = server.data.records;
 assert.equal(saved.length, 1);
 assert.deepEqual([saved[0].type, saved[0].category], ['activity', '놀이']);
 assert.equal(saved[0].end, '');
 assert.match(b.get('#toast').innerHTML, /🧸 놀이 저장했어요/);

 // The sleep-start button keeps starting an open sleep on a short tap.
 await b.click({sleepStart: '1'});
 const sleep = server.data.records.find(x => x.type === 'sleep');
 assert.equal(sleep.end, '');
 assert.equal(server.stopwatchCalls, undefined);
 // Moving the finger (scrolling) also cancels a long press.
 b.eval("page='home'");
 b.events.get('pointerdown')({target: button({add: 'feeding'}), button: 0, clientX: 10, clientY: 10});
 b.events.get('pointermove')({clientX: 10, clientY: 60});
 await wait(700);
 assert.equal(server.stopwatchCalls, undefined);
});

test('holding the feeding button times a feeding; finishing saves it as a record with start and end, and ends the nap', async () => {
 const server = family(), b = phone(server);
 server.data.records.push({id: 'nap', type: 'sleep', date: b.eval('Somhouse.localDateTime(new Date(Date.now()-7200000))'), end: '', category: '낮잠', memo: ''});
 await b.login();
 b.home();
 await longPress(b, {add: 'feeding'}, 1700);
 assert.equal(server.settings.stopwatch.kind, 'feeding');
 await b.click({add: 'feeding'});
 assert.equal(b.get('#dialog').open, false, 'the click after a long press does not open the form');
 startedAgo(b, 15 * 60);
 await b.click({swStop: 'finish'});
 const feeding = server.data.records.find(x => x.type === 'feeding');
 assert.equal(feeding.id, 'sw-w1');
 assert.equal(feeding.amount, '15분');
 assert.match(feeding.memo, /^스톱워치 \d\d:\d\d~\d\d:\d\d$/);
 assert.equal(server.data.records.find(x => x.id === 'nap').end, feeding.date);
 assert.match(b.get('#toast').innerHTML, /🍼 수유 15분 저장했어요 \(\d\d:\d\d~\d\d:\d\d\) · 낮잠 끝냄/);
 await b.click({toast: '0'});
 assert.equal(server.data.records.some(x => x.type === 'feeding'), false);
 assert.equal(server.data.records.find(x => x.id === 'nap').end, '', 'undo reopens the nap');
});

test('a timed sleep saves its start and wake time; cancel leaves no record', async () => {
 const server = family(), b = phone(server);
 await b.login();
 b.home();
 await b.click({swStart: 'sleep'});
 startedAgo(b, -90);  // not yet a minute before now, whatever second the test runs at
 await b.click({swStop: 'finish'});
 assert.equal(b.alerts.length, 1, 'under a minute is too short for a sleep');
 assert.ok(server.settings.stopwatch, 'and it keeps running');
 startedAgo(b, 40 * 60);
 await b.click({swStop: 'finish'});
 const sleep = server.data.records.find(x => x.type === 'sleep');
 assert.ok(sleep.end > sleep.date);
 assert.equal(b.eval(`Somhouse.sleepMinutes(${JSON.stringify(sleep)})`) >= 39, true);
 assert.match(b.get('#toast').innerHTML, /😴 수면 4\d분 저장했어요/);

 await b.click({swStart: 'play'});
 await b.click({swStop: 'cancel'});
 assert.equal(server.settings.stopwatch, null);
 assert.equal(server.data.records.some(x => x.type === 'activity'), false);
});

test('nothing is held or shown for a family the feature is not turned on for', async () => {
 const server = family(), b = browser({server, features: {stopwatch: 'home'}, modules: ['stopwatch']});
 await b.login('someone@example.com');
 b.eval("shared.family={home:false,name:''};page='home';render()");
 assert.doesNotMatch(b.get('#content').innerHTML, /data-sw-/);
 b.events.get('pointerdown')({target: button({sleepStart: '1'}), button: 0, clientX: 0, clientY: 0});
 await wait(700);
 assert.equal(b.calls.some(x => x.url.endsWith('/api/stopwatch')), false);
});
