'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {browser, family} = require('./helpers/browser.cjs');
const Somhouse = require('../service.js');

const at = minutesAgo => Somhouse.localDateTime(new Date(Date.now() - minutesAgo * 60000));
const feeding = (id, amount, minutesAgo, child) => ({id, type: 'feeding', date: at(minutesAgo), category: '분유', amount, memo: '', ...(child === undefined ? {} : {child})});
const click = (b, dataset) => b.events.get('click')({target: {closest: sel => (sel === 'a' ? null : {dataset})}});
const submit = b => b.get('#form').onsubmit({preventDefault() {}, target: b.get('#form')});

// An old record (no child), one for each baby.
function twins(children = ['솜이', '솜이2']) {
  const server = family();
  server.settings = {children};
  server.data.records.push(feeding('old', '90ml', 300), feeding('mine', '100ml', 200, '솜이'), feeding('second', '150ml', 100, '솜이2'));
  return server;
}

test('a record without a baby, or naming one no longer registered, belongs to the first baby', () => {
  const names = ['솜이', '솜이2'], records = [{id: 'a'}, {id: 'b', child: '솜이2'}, {id: 'c', child: '예전이름'}, {id: 'd', child: '솜이'}];
  assert.deepEqual(Somhouse.forChild(records, '솜이', names).map(x => x.id), ['a', 'c', 'd']);
  assert.deepEqual(Somhouse.forChild(records, '솜이2', names).map(x => x.id), ['b']);
  assert.equal(Somhouse.forChild(records, '솜이', ['솜이']), records, 'one baby: every record, untouched');
  assert.equal(Somhouse.forChild(records, '', []), records);
  assert.equal(Somhouse.forChild(records, '없는이름', names), records, 'an unknown pick filters nothing');
  assert.equal(Somhouse.childOf({}, names), '솜이');
  // The summaries run on the filtered list.
  const today = Somhouse.localDateTime().slice(0, 10), list = [feeding('x', '100ml', 0), feeding('y', '50ml', 0, '솜이2')];
  assert.equal(Somhouse.rangeSummary(Somhouse.forChild(list, '솜이2', names), today, today).volume, 50);
});

test('with one baby the home screen is the same as before and saves carry no baby', async () => {
  const b = browser({server: twins([])});
  await b.login();
  b.eval("page='home';render()");
  const plain = b.get('#content').innerHTML;
  b.eval("shared.settings={...shared.settings,children:['솜이']};render()");
  const html = b.get('#content').innerHTML;
  assert.doesNotMatch(html, /data-child=|child-bar/);
  assert.equal(html, plain);
  assert.match(html, /150ml/, 'every record counts, whoever it names');
  await click(b, {diaper: '소변'});
  assert.equal(b.server.data.records.find(x => x.type === 'diaper').child, undefined);
  b.eval("page='stats';render()");
  assert.doesNotMatch(b.get('#content').innerHTML, /data-child=/);
});

test('two babies: name buttons on top of home, and each shows only its own records', async () => {
  const b = browser({server: twins()});
  await b.login();
  b.eval("page='home';render()");
  let html = b.get('#content').innerHTML;
  assert.match(html, /data-child="솜이" aria-pressed="true">👶 솜이<\/button><button type="button" class="secondary" data-child="솜이2" aria-pressed="false">👶 솜이2/);
  assert.ok(html.indexOf('child-bar') < html.indexOf('now-card'), 'above the latest-feeding card');
  // The first baby shows its own and the old record (90ml), not the second baby's.
  assert.match(html, /분유 100ml/);
  assert.doesNotMatch(html, /150ml/);
  const groups = b.eval('recordGroups(sorted("records"))');
  assert.match(groups, /90ml/, 'the old record is the first baby\'s');
  assert.match(groups, /100ml/);
  assert.doesNotMatch(groups, /150ml/);

  await click(b, {child: '솜이2'});
  html = b.get('#content').innerHTML;
  assert.match(html, /data-child="솜이2" aria-pressed="true"/);
  assert.match(html, /분유 150ml/);
  assert.doesNotMatch(html, /100ml|90ml/);
  for (const view of ['patternView()', 'statsView()', 'recordGroups(sorted("records"))']) {
    const out = b.eval(view);
    assert.match(out, /150/, view);
    assert.doesNotMatch(out, /100ml|90ml|분유 100|분유 90/, view);
  }
  b.eval("page='records';render()");
  html = b.get('#content').innerHTML;
  assert.match(html, /기록 1개/);
  assert.match(html, /data-child="솜이2" aria-pressed="true"/);
  b.eval("page='stats';render()");
  assert.match(b.get('#content').innerHTML, /<td>1회<\/td><td>150 ml<\/td>/);
  assert.doesNotMatch(b.get('#content').innerHTML, /<td>2회<\/td>|<td>3회<\/td>/);
});

test('the picked baby is remembered on this phone and new records are saved for that baby', async () => {
  const server = twins(), local = new Map([['somhouse-v1', JSON.stringify({records: [], schedule: [], shopping: []})]]);
  const b = browser({server, local});
  await b.login();
  b.eval("page='home';render()");
  await click(b, {child: '솜이2'});
  await click(b, {diaper: '대변'});
  assert.equal(server.data.records.find(x => x.type === 'diaper').child, '솜이2');
  await click(b, {sleepStart: '1'});
  assert.equal(server.data.records.find(x => x.type === 'sleep').child, '솜이2');
  b.eval("openForm('feeding')");
  b.get('#form').values = {date: at(5), category: '분유', amount: '130', memo: ''};
  await submit(b);
  assert.equal(server.data.records.find(x => x.amount === '130ml').child, '솜이2');
  // Editing an old record keeps it with the first baby.
  b.eval("openForm('feeding',data.records.find(x=>x.id==='old'))");
  b.get('#form').values = {date: server.data.records.find(x => x.id === 'old').date, category: '분유', amount: '95', memo: ''};
  await submit(b);
  assert.equal(server.data.records.find(x => x.id === 'old').child, undefined);
  // A tap on a name that is not registered changes nothing.
  await click(b, {child: '<b>남</b>'});
  assert.equal(b.eval('pickedChild()'), '솜이2');

  const again = browser({server, local});
  await again.login();
  assert.equal(again.eval('pickedChild()'), '솜이2');
  again.eval("page='home';render()");
  assert.match(again.get('#content').innerHTML, /data-child="솜이2" aria-pressed="true"/);
  await again.login('someone@example.com');
  assert.equal(again.eval('pickedChild()'), '솜이', 'another account starts with the first baby');
});

test('a timer feeding is saved for the picked baby by the timer request itself', async () => {
  const server = twins();
  const b = browser({server});
  await b.login();
  b.eval("page='home';render()");
  await click(b, {child: '솜이2'});
  await b.eval("timerAction('start','좌')");
  assert.equal(server.settings.timer.child, '솜이2');
  assert.match(b.get('#content').innerHTML, /🤱 솜이2 직수 중/, 'with two babies the timer says whose it is');
  const before = b.calls.length;
  await b.eval("timerAction('finish')");
  assert.equal(server.data.records.find(x => x.id === 'timer-1').child, '솜이2');
  assert.deepEqual(server.timerCalls.map(x => x.child), ['솜이2', '솜이2']);
  assert.ok(!b.calls.slice(before).some(c => c.options?.method === 'PUT'), 'no second save that could fail on its own');
  assert.match(b.get('#toast').innerHTML, /저장했어요/);
});

test('the baby cannot change while a timer request is on its way', async () => {
  const server = twins();
  server.settings.timer = {segments: [{side: '좌', start: '2026-11-20T10:00:00'}], by: 'family1'}; // started before babies were told apart
  const b = browser({server});
  await b.login();
  b.eval("page='home';render()");
  await click(b, {child: '솜이2'});
  const pending = b.eval("timerAction('finish')");
  await click(b, {child: '솜이'});
  assert.equal(b.eval('pickedChild()'), '솜이2', 'the name button waits');
  b.eval("pickChild('솜이')"); // even a pick that slips in goes nowhere: the baby was taken before the request
  await pending;
  assert.equal(server.timerCalls.at(-1).child, '솜이2');
  assert.equal(server.data.records.find(x => x.id === 'timer-1').child, '솜이2');
});

test('one baby\'s feeding does not end a sibling\'s sleep', async () => {
  const server = twins();
  server.data.records.push({id: 'nap', type: 'sleep', date: at(30), end: '', category: '낮잠', memo: ''});
  const b = browser({server});
  await b.login();
  b.eval("page='home';render()");
  assert.match(b.eval('nowCard()'), /자는 중/);
  await click(b, {child: '솜이2'});
  assert.doesNotMatch(b.eval('nowCard()'), /자는 중/);
  await click(b, {repeatCategory: '분유', repeatAmount: '150ml'});
  assert.equal(server.data.records.find(x => x.id === 'nap').end, '');
  assert.match(b.get('#toast').innerHTML, /저장했어요/);
  assert.doesNotMatch(b.get('#toast').innerHTML, /끝냄/);
  await click(b, {child: '솜이'});
  assert.match(b.eval('nowCard()'), /자는 중/, 'the first baby is still asleep');
  await click(b, {repeatCategory: '분유', repeatAmount: '100ml'});
  assert.match(b.get('#toast').innerHTML, /낮잠 끝냄/);
  assert.ok(server.data.records.find(x => x.id === 'nap').end);
});

test('the shared feeding and nap alarms are shown only while there is one baby', async () => {
  const server = twins();
  server.data.records.push({id: 'z', type: 'sleep', date: at(120), end: at(60), category: '낮잠', memo: ''});
  const b = browser({server});
  await b.login();
  b.eval(`shared.googleStatus={feeding_alarm:{enabled:true,next:${JSON.stringify(at(-60))},usual:'14:05'},nap_alarm:{enabled:true,next:${JSON.stringify(at(-30))},usual_minutes:90}}`);
  for (const pick of ['솜이', '솜이2']) {
    await click(b, {child: pick});
    assert.doesNotMatch(b.eval('nowCard()'), /밥 알람|낮잠 알람/, pick);
  }
  b.eval("shared.settings={...shared.settings,children:['솜이']}");
  const html = b.eval('nowCard()');
  assert.match(html, /⏰ 밥 알람/);
  assert.match(html, /⏰ 낮잠 알람/);
});

test('a baby with no records yet is told to start, not to change the search', async () => {
  const server = family();
  server.settings = {children: ['솜이', '솜이2']};
  server.data.records.push(feeding('old', '90ml', 300), feeding('mine', '100ml', 200, '솜이'));
  const b = browser({server});
  await b.login();
  await click(b, {child: '솜이2'});
  b.eval("page='records';render()");
  assert.match(b.get('#content').innerHTML, /아직 기록이 없어요. 추가 버튼으로 시작해보세요./);
  assert.doesNotMatch(b.get('#content').innerHTML, /검색 조건에 맞는 기록이 없어요/);
  await click(b, {child: '솜이'});
  b.eval("filters.records={query:'없는말'};render()");
  assert.match(b.get('#content').innerHTML, /검색 조건에 맞는 기록이 없어요/);
});

test('baby names are escaped on the buttons', async () => {
  const b = browser({server: twins(['솜이', '<i>솜</i>'])});
  await b.login();
  const bar = b.eval('childBar()');
  assert.match(bar, /&lt;i&gt;솜&lt;\/i&gt;/);
  assert.doesNotMatch(bar, /<i>/);
});

test('records checks, the calendar and the paediatrician summary count one baby at a time', async () => {
  const server = twins(), noon = Somhouse.localDateTime().slice(0, 10) + 'T00:01';
  server.data.records = [{...feeding('a', '100ml', 0, '솜이'), date: noon}, {...feeding('b', '100ml', 0, '솜이2'), date: noon}, {...feeding('c', '70ml', 0, '솜이2'), date: noon}];
  const b = browser({server});
  await b.login();
  assert.equal(b.eval("recordChecks().filter(x=>x.kind==='twin').length"), 0, 'twins fed the same amount at once are not a duplicate');
  assert.equal(b.eval('reportData().days.at(-1).ml'), 100);
  assert.equal(b.eval(`dayItems('${noon.slice(0, 10)}').feeding.length`), 1);
  assert.match(b.eval('reportView()'), /· 솜이 · 솜하우스 기록/);
  await click(b, {child: '솜이2'});
  assert.equal(b.eval('reportData().days.at(-1).ml'), 170);
  assert.equal(b.eval(`dayItems('${noon.slice(0, 10)}').feeding.length`), 2);
  assert.match(b.eval('reportView()'), /· 솜이2 · 솜하우스 기록/);
  assert.match(b.eval('calendarView()'), /data-child="솜이2" aria-pressed="true"/);
  server.data.records.push({...feeding('d', '70ml', 0, '솜이2'), date: noon});
  await b.eval('refreshShared(true)');
  assert.equal(b.eval("recordChecks().filter(x=>x.kind==='twin').length"), 1, 'a real duplicate of one baby is still found');
});

test('what an AI wrote about one baby is not shown for the other', async () => {
  const b = browser({server: twins()});
  await b.login();
  b.eval("aiHelp.stats.summary='첫째 요약';report.text='첫째 메모'");
  await click(b, {child: '솜이2'});
  assert.equal(b.eval('aiHelp.stats.summary+report.text'), '');
});

test('activities, firsts and diaries belong to the picked baby', async () => {
  const b = browser({server: twins(), features: {milestone: 'all'}, modules: ['milestone']});
  await b.login();
  b.eval("page='home';render()");
  await click(b, {child: '솜이2'});
  await click(b, {activity: '터미타임'});
  assert.equal(b.server.data.records.find(x => x.type === 'activity').child, '솜이2');
  assert.match(b.eval('nowCard()'), /오늘 터미타임 0분 · 1회/);
  b.server.data.records.push({id: 'm', type: 'milestone', date: '2026-11-20', title: '뒤집기', memo: '', child: '솜이2'}, {id: 'y', type: 'diary', date: '2026-11-20', title: '둘째 일기', text: '글', child: '솜이2'});
  await b.eval('refreshShared(true)');
  const firsts = () => { b.eval("page='milestone';render()"); return b.get('#content').innerHTML; };
  const diary = () => { b.eval("page='records';filters.records={type:'diary'};render()"); return b.get('#content').innerHTML; };
  assert.match(firsts(), /기록 1개/); assert.match(diary(), /둘째 일기/);
  await click(b, {child: '솜이'});
  assert.match(firsts(), /기록 0개/); assert.doesNotMatch(diary(), /둘째 일기/);
  assert.doesNotMatch(b.eval('nowCard()'), /터미타임 0분 · 1회/);
});

test('a stopwatch keeps the baby it was started for, whichever baby is on screen at the end', async () => {
  const server = twins(), b = browser({server, features: {stopwatch: 'all'}, modules: ['stopwatch']}), base = b.context.fetch;
  b.context.fetch = async (url, options) => {
    if (!url.endsWith('/api/stopwatch')) return base(url, options);
    const request = JSON.parse(options.body);
    server.settings.stopwatch = request.action === 'start' ? {id: 'w', kind: request.kind, start: at(12) + ':00', by: 'x', child: request.child} : null;
    return {ok: true, json: async () => JSON.parse(JSON.stringify({data: server.data, settings: server.settings}))};
  };
  await b.login();
  b.eval("page='home';render()");
  await click(b, {child: '솜이2'});
  await click(b, {swStart: 'tummy'});
  assert.equal(server.settings.stopwatch.child, '솜이2');
  await click(b, {child: '솜이'});
  assert.match(b.get('#content').innerHTML, /솜이2 🐢 터미타임 재는 중/);
  await click(b, {swStop: 'finish'});
  assert.equal(server.data.records.find(x => x.type === 'activity').child, '솜이2');
});

test('the same names in another order are not sent as a rename', async () => {
  const b = browser({server: twins()}), sent = [];
  await b.login();
  b.context.saved = sent;
  b.eval('shared.saveSettings=async(list,rename)=>{saved.push([list,rename]);return {data,settings:shared.settings};}');
  b.context.prompt = () => '솜이2, 솜이';
  await b.eval('manageChildren()');
  b.context.prompt = () => '솜이, 하늘';
  await b.eval('manageChildren()');
  assert.equal(JSON.stringify(sent), JSON.stringify([[['솜이2', '솜이'], null], [['솜이', '하늘'], {'솜이2': '하늘'}]]));
});

test('a new record made by any feature belongs to the baby on screen; saving an old one again does not move it', async () => {
  const b = browser({server: twins()});
  await b.login();
  await click(b, {child: '솜이2'});
  await b.eval("changeItem('records',{id:'n',type:'diaper',date:'2026-11-20T10:00',category:'소변',memo:''})");
  assert.equal(b.server.data.records.find(x => x.id === 'n').child, '솜이2');
  await b.eval("changeItem('records',{...data.records.find(x=>x.id==='old'),amount:'95ml'})");
  assert.equal(b.server.data.records.find(x => x.id === 'old').child, undefined);
  assert.equal(b.eval("SomhouseFeatures.records().some(x=>x.id==='old')"), false, 'features count the baby on screen');
});
