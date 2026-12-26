'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {browser, family} = require('./helpers/browser.cjs');
const {feedingGaps, wakeGaps, dayEntries} = require('../features/patterns.js');
// The feature's CSS is only added in a real page, so it is checked from the source.
const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../features/patterns.js'), 'utf8');

const now = new Date(2026, 11, 25, 12, 0);
const feed = (id, date) => ({id, type: 'feeding', date, category: '분유', amount: '120ml', memo: ''});
const sleep = (id, date, end = '') => ({id, type: 'sleep', date, end, category: '밤잠', memo: ''});

test('feeding gaps belong to the later feeding and skip long, zero and future gaps', () => {
 const records = [feed('a', '2026-12-23T08:00'), feed('b', '2026-12-24T22:00'), feed('c', '2026-12-25T01:00'),
  feed('d', '2026-12-25T04:30'), feed('e', '2026-12-25T04:30'), feed('f', '2026-12-25T13:00'),
  {id: 'h', type: 'hospital', date: '2026-12-25T02:00', hospital: '솜소아과', reason: '검진'}];
 assert.deepEqual(feedingGaps(records, 2, now), [
  {day: '2026-12-24', gaps: [], average: null},
  {day: '2026-12-25', gaps: [
   {id: 'c', from: '2026-12-24T22:00', to: '2026-12-25T01:00', minutes: 180},
   {id: 'd', from: '2026-12-25T01:00', to: '2026-12-25T04:30', minutes: 210}], average: 195},
 ]);
 assert.equal(feedingGaps([], 30, now).length, 30, 'every day of the period has a row');
});

test('time awake runs from the latest wake-up to the next sleep, including one still going', () => {
 const records = [sleep('s0', '2026-12-24T06:00', '2026-12-24T08:00'), sleep('s1', '2026-12-24T20:00', '2026-12-24T23:00'),
  sleep('s2', '2026-12-25T00:10', '2026-12-25T03:00'), sleep('s4', '2026-12-25T02:00', '2026-12-25T02:30'), sleep('s3', '2026-12-25T03:40')];
 assert.deepEqual(wakeGaps(records, 2, now), [
  {day: '2026-12-24', gaps: [], average: null},
  {day: '2026-12-25', gaps: [
   {id: 's2', from: '2026-12-24T23:00', to: '2026-12-25T00:10', minutes: 70},
   {id: 's3', from: '2026-12-25T03:00', to: '2026-12-25T03:40', minutes: 40}], average: 55},
 ], 'a 12-hour gap is a missing record, and a sleep inside another has no gap');
 const forgotten = [sleep('x1', '2026-12-25T08:00'), sleep('x2', '2026-12-25T09:00', '2026-12-25T09:30'), sleep('x3', '2026-12-25T11:00', '2026-12-25T11:30')];
 assert.deepEqual(wakeGaps(forgotten, 1, now)[0].gaps.map(g => [g.id, g.minutes]), [['x3', 90]], 'no gap after a sleep without a wake time');
});

test('one day lists sleeps, feedings, diapers and other records in time order', () => {
 const records = [sleep('s1', '2026-12-24T20:00', '2026-12-24T23:00'), sleep('night', '2026-12-24T23:30', '2026-12-25T01:00'),
  {id: 'dp', type: 'diaper', date: '2026-12-25T01:00', category: '소변', memo: ''}, feed('c', '2026-12-25T01:00'), sleep('s3', '2026-12-25T03:40')];
 const extra = [{date: '2026-12-25T09:00', text: '유축', page: 'pumping'}, {date: '2026-12-24T09:00', text: '어제', page: 'pumping'}, {date: '2026-12-25T13:00', text: '나중', page: 'pumping'}];
 const list = dayEntries(records, '2026-12-25', extra, now);
 assert.deepEqual(list.map(x => [x.kind, x.id, x.at]), [['sleep', 'night', 0], ['feed', 'c', 60], ['diaper', 'dp', 60], ['sleep', 's3', 220], ['other', undefined, 540]]);
 assert.equal(list[0].before, true, 'a sleep from the night before is marked');
 assert.equal(list[3].open, true); assert.equal(list[3].to, 720, 'a sleep still going runs until now');
});

async function setup(more = () => []) {
 const server = family(), b = browser({features: {patterns: 'home', pumping: 'home'}, modules: ['patterns'], server});
 const today = b.eval('Somhouse.localDateTime().slice(0,10)'), yesterday = b.eval(`Somhouse.addDays('${today}',-1)`);
 server.data.records.push(feed('f0', yesterday + 'T09:00'), feed('f1', yesterday + 'T12:00'), feed('f2', yesterday + 'T15:30'),
  {id: 'd1', type: 'diaper', date: yesterday + 'T10:00', category: '소변', memo: ''},
  {id: 'sl', type: 'sleep', date: yesterday + 'T13:00', end: yesterday + 'T14:00', category: '낮잠', memo: ''},
  {id: 'sl2', type: 'sleep', date: yesterday + 'T16:00', end: yesterday + 'T17:00', category: '낮잠', memo: ''},
  {...feed('ft', today + 'T00:00'), amount: '90ml'}, {id: 'dt', type: 'diaper', date: today + 'T00:00', category: '대변', memo: ''}, ...more(yesterday));
 await b.login();
 b.eval("page='stats';render()");
 const click = dataset => b.events.get('click')({target: {closest: sel => sel === 'a' ? null : {dataset}}});
 const html = () => b.get('#content').innerHTML;
 return {b, today, yesterday, click, html};
}
// Escaped for use inside a RegExp: "12월 25일 \(금\)".
const label = day => `${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일 \\(${'일월화수목금토'[new Date(day + 'T12:00').getDay()]}\\)`;

test('the stats page puts the three tabs above the 7-day pattern, which stays as it was', async () => {
 const {html} = await setup();
 assert.match(html(), /data-fx-pattern-tab="day"[^>]*>일과표<[\s\S]*data-fx-pattern-tab="week" aria-selected="true"[^>]*>주간 패턴<[\s\S]*>간격 패턴<\/button><\/div><section class="card pattern"><h2>최근 7일 하루 흐름<\/h2>/);
 assert.equal(html().split('최근 7일 하루 흐름').length, 2, 'the pattern card is drawn once');
 assert.match(html(), /<h2 class="section-head">수유<\/h2>/);
});

test('일과표 shows today in time order, the arrow goes to yesterday, and a mark opens its record', async () => {
 const {b, today, yesterday, click, html} = await setup();
 b.eval("SomhouseFeatures.register({id:'pumping',timeline:()=>[{date:Somhouse.localDateTime().slice(0,10)+'T00:00',text:'유축 <b>',page:'pumping'}]});page='stats';render()");
 await click({fxPatternTab: 'day'});
 assert.match(html(), new RegExp(`data-fx-pattern-day="${yesterday}" aria-label="이전 날">‹</button><h2>${label(today)}</h2>[^]*?aria-label="다음 날" disabled>›`));
 assert.doesNotMatch(html(), /최근 7일 하루 흐름/);
 const lines = () => html().split('class="fx-lines"')[1];
 assert.match(lines(), /data-id="ft"[^>]*>🍼 수유 00:00 분유 90ml[\s\S]*data-id="dt"[^>]*>🧷 기저귀 00:00 대변[\s\S]*data-page="pumping">📝 00:00 유축 &lt;b&gt;/);
 assert.match(html(), /class="fx-mark fx-feed" style="top:0.00%" data-action="edit" data-key="records" data-id="ft"/);

 await click({fxPatternDay: yesterday});
 assert.match(html(), new RegExp(`<h2>${label(yesterday)}</h2><button type="button" class="plain" data-fx-pattern-day="${today}" aria-label="다음 날">›`));
 assert.match(lines(), /data-id="f0"[\s\S]*data-id="d1"[\s\S]*data-id="f1"[\s\S]*data-id="sl"[^>]*>😴 낮잠 13:00~14:00[\s\S]*data-id="f2"[\s\S]*data-id="sl2"/);
 assert.doesNotMatch(lines(), /data-id="ft"/);
 assert.match(html(), /class="fx-sleep" style="top:54.17%;height:4.17%" data-action="edit" data-key="records" data-id="sl"/);

 await click({action: 'edit', key: 'records', id: 'f1'});
 assert.equal(b.get('#dialog').open, true);
 assert.equal(b.get('#formtitle').textContent, '수정 · 수유 기록');

 await click({fxPatternDay: today});
 assert.match(html(), new RegExp(`<h2>${label(today)}</h2>`));
});

test('일과표 shows activities too, in the last lane, and their end time in the list', async () => {
 const {b, yesterday: day, click, html} = await setup();
 b.server.data.records = [{id: 'tt', type: 'activity', date: day + 'T10:00', end: day + 'T10:12', category: '터미타임', memo: ''}, {id: 'pl', type: 'activity', date: day + 'T10:05', end: '', category: '놀이', memo: ''}];
 await b.eval('refreshShared(true)');
 await click({fxPatternTab: 'day'});
 await click({fxPatternDay: day});
 assert.match(html(), /class="fx-mark fx-activity" style="top:41\.67%" data-action="edit" data-key="records" data-id="tt"/);
 assert.match(html(), /class="fx-mark fx-activity moved"[^>]*data-id="pl"/, 'close marks are kept apart');
 assert.match(html(), /🧸 터미타임 10:00~10:12<\/button>[\s\S]*🧸 놀이 10:05<\/button>/);
});

test('일과표 keeps close marks apart and inside the day, so each one can still be tapped', async () => {
 const {html, click, yesterday} = await setup(day => [feed('n1', day + 'T20:00'), feed('n2', day + 'T20:10'),
  {id: 'z1', type: 'diaper', date: day + 'T23:50', category: '소변·대변', memo: ''}, {id: 'z2', type: 'diaper', date: day + 'T23:55', category: '소변', memo: ''}]);
 await click({fxPatternTab: 'day'});
 await click({fxPatternDay: yesterday});
 assert.match(html(), /class="fx-mark fx-feed" style="top:83.33%" [^>]*data-id="n1"[^>]*><span>20:00 120</, 'the first mark stays at its time');
 assert.match(html(), /class="fx-mark fx-feed moved" style="top:85.90%" [^>]*data-id="n2"[^>]*><span>20:10 120</, 'the next one moves down by one mark and keeps its own time');
 assert.match(html(), /class="fx-mark fx-diaper moved" style="top:97.43%" [^>]*data-id="z1"[^>]*><span>23:50 소변·대변</);
 assert.match(html(), /class="fx-mark fx-diaper moved" style="top:100.00%" [^>]*data-id="z2"/, 'a late cluster is pushed back up, not past midnight');
 assert.match(html(), /class="fx-mark fx-feed" style="top:50.00%" [^>]*data-id="f1"/, 'marks far apart do not move');
 assert.match(html(), /<div class="fx-day"><div class="fx-area">/);
 assert.match(css, /\.fx-day\{padding:12px 0/, '00:00 and 24:00 marks stay inside the chart');
 assert.match(css, /\.fx-mark\{[^}]*max-width:23%;box-sizing:border-box;/, 'long labels stay in their lane');
 assert.match(css, /\.fx-mark span\{[^}]*overflow:hidden;white-space:nowrap;text-overflow:ellipsis/, 'and end in … after the time');
 assert.match(css, /\.fx-now\{[^}]*pointer-events:none/, 'the now line never takes a tap');
 assert.match(css, /\.fx-day \.fx-sleep\{min-height:22px\}/, 'a short sleep is still big enough to tap');
});

test('간격 패턴 draws feeding gaps and time awake as bars per day, and a bar opens its record', async () => {
 const {b, click, html} = await setup();
 await click({fxPatternTab: 'gap'});
 const [feedPart, wakePart] = html().split('깬 뒤 다시 잠들기까지');
 const yesterdayRow = feedPart.split('class="pt-row fx-gap-row"')[2];
 assert.match(yesterdayRow, /어제/);
 assert.match(yesterdayRow, /class="fx-gap feed" data-action="edit" data-key="records" data-id="f1" title="수유 간격 3시간 \(09:00→12:00\)"[^>]*><span style="height:37.5%"><\/span><\/button>/,
  'the button is the whole track height and only the inner bar shows the length');
 assert.match(yesterdayRow, /data-id="f2"[\s\S]*3시간 15분<\/span>/, 'the day average is on the right');
 assert.doesNotMatch(feedPart, /data-id="ft"/, 'an 8½-hour gap is left out as a missing record');
 assert.match(feedPart, /7일 평균 <strong>3시간 15분<\/strong> · 2번/);
 assert.match(wakePart, /class="fx-gap wake" [^>]*data-id="sl2"[^>]*><span style="height:25.0%">/);
 assert.match(css, /\.fx-gap\{[^}]*height:100%[^}]*background:transparent/, 'the tap area fills the track');
 assert.match(css, /\.fx-gap-track\{[^}]*height:64px[^}]*overflow-x:auto/, 'many bars scroll instead of covering the average');
 assert.equal(feedPart.split('class="pt-row fx-gap-row"').length - 1, 7);

 await click({statsDays: '30'});
 assert.match(html(), /aria-pressed="true">30일/);
 assert.equal(html().split('깬 뒤 다시 잠들기까지')[0].split('class="pt-row fx-gap-row"').length - 1, 30);

 await click({action: 'edit', key: 'records', id: 'sl2'});
 assert.equal(b.get('#formtitle').textContent, '수정 · 수면 기록');
});

test('without the feature the stats page has no tabs', async () => {
 const b = browser({server: family()});
 await b.login();
 b.eval("page='stats';render()");
 assert.doesNotMatch(b.get('#content').innerHTML, /fx-pattern-tab/);
 assert.match(b.get('#content').innerHTML, /최근 7일 하루 흐름/);
});
