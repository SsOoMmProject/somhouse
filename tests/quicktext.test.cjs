'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {read, parse, normalize} = require('../features/quicktext.js');
const {browser} = require('./helpers/browser.cjs');

const NOW = '2026-11-21T14:00';
const one = (text, records = [], now = NOW) => { const list = parse(text, now, records); assert.equal(list.length, 1, text); return list[0]; };
const pick = x => { const {type, date, end, category, amount} = x.record; return {type, date, ...(end ? {end} : {}), category, ...(amount !== undefined ? {amount} : {})}; };

test('the example sentence becomes a feeding and a sleep, moving forward in time', () => {
 const list = parse('새벽 3시 분유 120 먹고 4시에 잠', NOW);
 assert.deepEqual(list.map(pick), [
  {type: 'feeding', date: '2026-11-21T03:00', category: '분유', amount: '120ml'},
  {type: 'sleep', date: '2026-11-21T04:00', category: '밤잠'},
 ]);
 assert.ok(list.every(x => !x.problems.length));
});

test('feedings: kinds, units and spoken forms', () => {
 for (const [text, category, amount] of [['분유 120', '분유', '120ml'], ['분유 120미리', '분유', '120ml'], ['분유 150 밀리리터 먹었어', '분유', '150ml'],
  ['혼합 100cc', '혼합', '100ml'], ['모유 15분', '모유', '15분'], ['직수 20분 했어', '모유', '20분'], ['젖 10분', '모유', '10분'], ['모유 80ml', '모유', '80ml']]) {
  const x = one(text);
  assert.deepEqual([x.record.type, x.record.category, x.record.amount, x.record.date], ['feeding', category, amount, NOW], text);
  assert.deepEqual(x.problems, [], text);
 }
});

test('a feeding with no amount is flagged, never guessed', () => {
 const x = one('분유 먹었어');
 assert.equal(x.record.amount, '');
 assert.deepEqual(x.problems, ['양을 입력해 주세요']);
 assert.equal(one('모유 먹임').record.amount, '');
});

test('a feeding with no stated kind follows what the family usually writes and says so', () => {
 const records = [{type: 'feeding', date: '2026-11-21T09:00', category: '혼합', amount: '100ml'}];
 const x = one('수유 120ml', records);
 assert.equal(x.record.category, '혼합');
 assert.match(x.notes.join(), /혼합로 넣었어요/);
 assert.equal(one('수유 15분').record.category, '모유');
});

test('times: relative, parts of the day, half hours and clock format', () => {
 for (const [text, date] of [['10분 전 분유 100', '2026-11-21T13:50'], ['2시간 전 분유 100', '2026-11-21T12:00'], ['1시간 30분 전 분유 100', '2026-11-21T12:30'],
  ['오전 9시 분유 100', '2026-11-21T09:00'], ['아침 7시 반 분유 100', '2026-11-21T07:30'], ['낮 12시 분유 100', '2026-11-21T12:00'],
  ['오후 1시 20분 분유 100', '2026-11-21T13:20'], ['13:45 분유 100', '2026-11-21T13:45'], ['세시 반 분유 100', '2026-11-21T03:30'],
  ['어제 밤 11시 분유 100', '2026-11-20T23:00'], ['어제 오후 3시 분유 100', '2026-11-20T15:00'], ['그저께 오전 8시 분유 100', '2026-11-19T08:00']]) {
  assert.equal(one(text).record.date, date, text);
 }
});

test('an hour with no part of the day means the latest past one', () => {
 assert.equal(one('2시 분유 100', [], '2026-11-21T14:30').record.date, '2026-11-21T14:00');
 assert.equal(one('2시 분유 100', [], '2026-11-21T13:30').record.date, '2026-11-21T02:00');
 assert.equal(one('11시 분유 100', [], '2026-11-21T01:00').record.date, '2026-11-20T23:00');
 assert.equal(one('12시 분유 100', [], '2026-11-21T01:00').record.date, '2026-11-21T00:00');
 assert.equal(one('밤 12시 분유 100', [], '2026-11-21T01:00').record.date, '2026-11-21T00:00');
 assert.equal(one('밤 2시 분유 100', [], '2026-11-21T05:00').record.date, '2026-11-21T02:00');
});

test('a time later than now is flagged when the day was said, and moved back with a note when it was not', () => {
 assert.deepEqual(one('오늘 오후 5시 분유 100').problems, ['지금보다 늦은 시각이에요']);
 const moved = one('오후 5시 분유 100');
 assert.equal(moved.record.date, '2026-11-20T17:00');
 assert.deepEqual(moved.problems, []);
 assert.match(moved.notes.join(), /11\/20 17:00로 넣었어요/);
 assert.deepEqual(one('오후 2시 5분 분유 100').problems, [], 'a few minutes ahead is a clock difference');
});

test('sleep: length, start and end, kinds and waking up', () => {
 assert.deepEqual(pick(one('낮잠 40분')), {type: 'sleep', date: '2026-11-21T13:20', end: NOW, category: '낮잠'});
 assert.match(one('낮잠 40분').notes.join(), /방금 깬/);
 assert.deepEqual(pick(one('오전 10시 낮잠 1시간 30분')), {type: 'sleep', date: '2026-11-21T10:00', end: '2026-11-21T11:30', category: '낮잠'});
 assert.equal(one('밤 9시 잠').record.category, '밤잠');
 assert.equal(one('오후 1시 잠들었어').record.category, '낮잠');
 const list = parse('오전 10시 잠들고 11시에 깼어', NOW);
 assert.equal(list.length, 1);
 assert.deepEqual(pick(list[0]), {type: 'sleep', date: '2026-11-21T10:00', end: '2026-11-21T11:00', category: '낮잠'});
});

test('"깼어" ends the sleep that is still open', () => {
 const open = {id: 's1', type: 'sleep', date: '2026-11-21T12:30', end: '', category: '낮잠', memo: ''};
 const x = one('방금 깼어', [open]);
 assert.equal(x.record.id, 's1');
 assert.equal(x.record.end, NOW);
 const none = one('방금 깼어');
 assert.deepEqual(none.problems, ['잠든 시각을 확인해 주세요']);
});

test('diapers', () => {
 for (const [text, category] of [['소변', '소변'], ['쉬 했어', '소변'], ['응가', '대변'], ['똥 쌌어', '대변'], ['대변 소변 둘 다', '둘 다'], ['쉬랑 응가', '둘 다']]) {
  assert.deepEqual([one(text).record.type, one(text).record.category], ['diaper', category], text);
 }
 assert.deepEqual(one('기저귀 갈았어').problems, ['종류를 골라 주세요']);
 assert.equal(one('10분 전 응가').record.date, '2026-11-21T13:50');
});

test('several things in one line', () => {
 const list = parse('아침 7시 분유 140, 8시에 응가, 9시 낮잠 1시간', NOW);
 assert.deepEqual(list.map(x => [x.record.type, x.record.date]), [['feeding', '2026-11-21T07:00'], ['diaper', '2026-11-21T08:00'], ['sleep', '2026-11-21T09:00']]);
});

test('words that are not records stay out', () => {
 for (const text of ['', '안녕하세요', '오늘 날씨 좋다', '내일 3시 소아과 예약']) assert.deepEqual(parse(text, NOW), [], text);
});

test('long input is cut before parsing', () => {
 assert.ok(normalize('분유 '.repeat(500)).length <= 200);
});

test('nothing is saved until a person presses save', async () => {
 const b = browser({features: {quicktext: 'home'}, modules: ['quicktext']});
 await b.login();
 b.eval("page='home';render()");
 assert.match(b.get('#content').innerHTML, /한 줄로 기록/);
 b.eval(`SomhouseFeatures.click({dataset:{qtRead:'1'}})`);
 assert.match(b.get('#content').innerHTML, /기록할 내용을 적어 주세요/);
 b.eval(`document.dispatch=null`);
 const input = b.events.get('input');
 input({target: {dataset: {qtInput: '1'}, value: '10분 전 분유 120 먹고 방금 쉬'}});
 await b.eval(`SomhouseFeatures.click({dataset:{qtRead:'1'}})`);
 assert.equal(b.server.data.records.length, 0);
 assert.match(b.get('#content').innerHTML, /2건 저장/);
 await b.eval(`SomhouseFeatures.click({dataset:{qtSave:'1'}})`);
 assert.deepEqual(b.server.data.records.map(x => x.type).sort(), ['diaper', 'feeding']);
 assert.match(b.get('#content').innerHTML, /2건 저장했어요/);
});

test('an item with a problem cannot be saved without being fixed', async () => {
 const b = browser({features: {quicktext: 'home'}, modules: ['quicktext']});
 await b.login();
 b.eval("page='home';render()");
 b.events.get('input')({target: {dataset: {qtInput: '1'}, value: '분유 먹었어'}});
 await b.eval(`SomhouseFeatures.click({dataset:{qtRead:'1'}})`);
 assert.doesNotMatch(b.get('#content').innerHTML, /건 저장<\/button>/);
 await b.eval(`SomhouseFeatures.click({dataset:{qtSave:'1'}})`);
 assert.equal(b.server.data.records.length, 0);
});

test('the guest does not get the card', async () => {
 const b = browser({features: {quicktext: 'all'}, modules: ['quicktext'], server: {...require('./helpers/browser.cjs').family(), readOnly: true}});
 await b.login('guest');
 b.eval("page='home';render()");
 assert.doesNotMatch(b.get('#content').innerHTML, /한 줄로 기록/);
});

// Sentences people actually say, at 2 in the afternoon on Friday 25 December. Each line lists what must come out:
// records as [kind, start, end, category, amount], "?" when a person has to check it, and what goes to another screen.
// A wrong value without "?" is the one thing that must never happen.
const SAID = [
 ['새벽 3시 분유 120 먹고 4시에 잠', ['feeding', '25T03:00', '', '분유', '120ml'], ['sleep', '25T04:00', '', '밤잠']],
 ['방금 분유 100 먹었어', ['feeding', '25T14:00', '', '분유', '100ml']],
 ['2시간 전에 기저귀 갈았어 응가', ['diaper', '25T12:00', '', '대변']],
 ['왼쪽 10분 오른쪽 5분 먹였어', ['feeding', '25T14:00', '', '모유', '15분']],
 ['직수 20분 동안 먹었어', ['feeding', '25T14:00', '', '모유', '20분']],
 ['낮잠 40분 잤어', ['sleep', '25T13:20', '25T14:00', '낮잠']],
 ['낮잠 잤어 40분', ['sleep', '25T13:20', '25T14:00', '낮잠']],
 ['한 시간 반 낮잠', ['sleep', '25T12:30', '25T14:00', '낮잠']],
 ['아까 1시쯤 응가하고 분유 140 먹음', ['diaper', '25T13:00', '', '대변'], ['feeding', '25T13:00', '', '분유', '140ml']],
 ['분유 120 타서 반만 먹음', ['feeding', '25T14:00', '', '분유', '60ml']],
 ['분유 150 타서 30 남겼어', ['feeding', '25T14:00', '', '분유', '120ml']],
 ['분유 120 조금 남겼어', ['?feeding', '25T14:00', '', '분유', '120ml']],
 ['아까 먹다 남긴 40 마저 먹었어', ['?feeding', '25T14:00', '', '분유', '40ml']],
 ['7시부터 9시 반까지 잤고 중간에 한 번 깨서 젖 물렸어', ['sleep', '25T07:00', '25T09:30', '낮잠'], ['?feeding', '25T09:30', '', '모유', '']],
 ['할머니가 점심 먹고 100 먹였대', ['?feeding', '25T14:00', '', '분유', '100ml']],
 ['밤새 두 번 먹었는데 1시랑 5시에 각각 90', ['feeding', '25T01:00', '', '분유', '90ml'], ['feeding', '25T05:00', '', '분유', '90ml']],
 ['분유 1시에 100, 4시에 120', ['feeding', '25T01:00', '', '분유', '100ml'], ['feeding', '25T04:00', '', '분유', '120ml']],
 ['분유 120 먹었어 기저귀 갈았어 응가', ['feeding', '25T14:00', '', '분유', '120ml'], ['diaper', '25T14:00', '', '대변']],
 ['분유 100 응가', ['feeding', '25T14:00', '', '분유', '100ml'], ['diaper', '25T14:00', '', '대변']],
 ['모유 10분 분유 40', ['feeding', '25T14:00', '', '모유', '10분'], ['feeding', '25T14:00', '', '분유', '40ml']],
 ['분유 모유 섞어서 100', ['feeding', '25T14:00', '', '혼합', '100ml']],
 ['1시 응가 2시 쉬 3시 분유 80', ['diaper', '25T01:00', '', '대변'], ['diaper', '25T02:00', '', '소변'], ['feeding', '25T03:00', '', '분유', '80ml']],
 ['10시에 분유 100 9시에 응가', ['?feeding', '25T10:00', '', '분유', '100ml'], ['?diaper', '25T09:00', '', '대변']],
 ['11시부터 1시까지 낮잠', ['sleep', '25T11:00', '25T13:00', '낮잠']],
 ['10시부터 6시까지 잤어', ['sleep', '24T22:00', '25T06:00', '밤잠']],
 ['어제 밤 10시에 자고 6시에 깼어', ['sleep', '24T22:00', '25T06:00', '밤잠']],
 ['12시에 잠들어서 아직 자', ['sleep', '25T12:00', '', '낮잠']],
 ['재웠어', ['sleep', '25T14:00', '', '낮잠']],
 ['지금 자는 중', ['?sleep', '25T14:00', '', '낮잠']],
 ['낮잠 자고 분유 100 먹었어', ['?sleep', '25T14:00', '', '낮잠'], ['feeding', '25T14:00', '', '분유', '100ml']],
 ['30분 전에 낮잠에서 깼어', ['?sleep', '25T13:30', '', '낮잠']],
 ['9시까지 잤어', ['?sleep', '25T09:00', '', '낮잠']],
 ['어제 저녁 7시에 목욕하고 8시에 분유 150 9시에 잠들었어', ['feeding', '24T20:00', '', '분유', '150ml'], ['sleep', '24T21:00', '', '밤잠']],
 ['12월 24일 3시에 분유 100', ['feeding', '24T15:00', '', '분유', '100ml']],
 ['이틀 전 오후 3시 응가', ['diaper', '23T15:00', '', '대변']],
 ['지난주 월요일 3시에 분유 100', ['?feeding', '25T03:00', '', '분유', '100ml']],
 ['오늘 아침에 응가', ['?diaper', '25T14:00', '', '대변']],
 ['낮잠 전에 분유 100', ['?feeding', '25T14:00', '', '분유', '100ml']],
 ['응가 두 번', ['?diaper', '25T14:00', '', '대변']],
 ['분유 800 먹음', ['?feeding', '25T14:00', '', '분유', '800ml']],
 ['분유 120 40 먹음', ['?feeding', '25T14:00', '', '분유', '120ml']],
 ['모유 15', ['?feeding', '25T14:00', '', '모유', '']],
 ['분유 먹었어 120', ['feeding', '25T14:00', '', '분유', '120ml']],
 ['쉬야 함', ['diaper', '25T14:00', '', '소변']],
 ['안 잤어', {other: '안 잤어'}],
 ['분유 안 먹었어', {other: '분유 안 먹었어'}],
 ['잠깐 외출했어', {other: '잠깐 외출했어'}],
 ['열이 떨어졌어', {other: '열이 떨어졌어'}],
 ['이유식 50 먹었어', {other: '이유식 50 먹었어'}],
 ['약 먹였어', {other: '약 먹였어'}],
 ['기저귀 거의 다 떨어졌어 사야 돼', {shopping: '기저귀'}],
 ['물티슈랑 기저귀 사야 돼', {shopping: '기저귀, 물티슈'}],
 ['내일 10시 반 소아과 예방접종', {schedule: '소아과 예방접종', date: '2026-12-26T10:30'}],
 ['다음 주 화요일 3시 병원 예약', {schedule: '병원', date: '2026-12-29T15:00'}],
 ['백일 사진 1월 3일 11시', {schedule: '백일 사진', date: '2027-01-03T11:00'}],
 ['오후 5시에 분유 120 먹일 거야', {schedule: '분유 120 먹일 거야', date: '2026-12-25T17:00'}],
 ['다음 사람한테 콧물 난다고 전해줘', {handoff: '콧물 난다'}],
 ['분유 120 먹였고 기저귀 거의 없어. 내일 10시 소아과', ['feeding', '25T14:00', '', '분유', '120ml'], {shopping: '기저귀'}, {schedule: '소아과', date: '2026-12-26T10:00'}],
];
test(`${SAID.length} everyday sentences: right, or marked to be checked, and nothing dropped`, () => {
 for (const [text, ...expected] of SAID) {
  const {items, rest} = read(text, '2026-12-25T14:00');
  const got = [...items.map(({record: r, problems}) => [(problems.length ? '?' : '') + r.type, r.date.slice(8), (r.end || '').slice(8), r.category, ...(r.type === 'feeding' ? [r.amount] : [])]),
   ...rest.map(x => (x.kind === 'other' ? {other: x.text} : {[x.kind]: x.kind === 'shopping' ? x.title.split(', ').sort().join(', ') : x.title, ...(x.date ? {date: x.date} : {})}))];
  assert.deepEqual(got, expected, text);
 }
});

test('words that were not understood stay in the memo of the record beside them', () => {
 const memo = text => read(text, '2026-12-25T14:00').items.map(x => x.record.memo);
 assert.deepEqual(memo('분유 120 먹고 토했어'), ['토했어']);
 assert.deepEqual(memo('할머니가 점심 먹고 100 먹였대'), ['할머니가 점심 먹고']);
 assert.deepEqual(memo('왼쪽 10분 오른쪽 5분 먹였어'), ['왼쪽 10분 · 오른쪽 5분']);
 assert.deepEqual(memo('분유 120 먹었어'), [''], 'nothing extra when everything was read');
});

test('things to buy, plans and messages open their own screens with the words filled in', async () => {
 const b = browser({features: {quicktext: 'home'}, modules: ['quicktext']});
 await b.login();
 b.eval("page='home';render()");
 b.events.get('input')({target: {dataset: {qtInput: '1'}, value: '기저귀 거의 없어, 내일 10시 소아과, 콧물 난다고 전해줘'}});
 const tap = dataset => b.eval(`SomhouseFeatures.click({dataset:${JSON.stringify(dataset)}})`);
 await tap({qtRead: '1'});
 const html = b.get('#content').innerHTML;
 assert.match(html, /🛒 살 것으로 보여요[\s\S]*기저귀[\s\S]*구매 목록에 넣기[\s\S]*📅 일정으로 보여요[\s\S]*10:00 · 소아과[\s\S]*일정에 넣기[\s\S]*📝 전달할 말로 보여요[\s\S]*콧물 난다/);
 assert.deepEqual([b.server.data.shopping.length, b.server.data.schedule.length], [0, 0], 'nothing is saved by reading');
 await tap({qtRest: '0'});
 assert.equal(b.get('#dialog').open, true);
 assert.match(b.get('#formtitle').textContent, /구매 목록/);
 assert.match(b.get('#fields').innerHTML, /value="기저귀"/);
 b.get('#dialog').open = false;
 await tap({qtSkip: '1'});
 assert.doesNotMatch(b.get('#content').innerHTML, /전달할 말로 보여요|살 것으로 보여요/);
 assert.match(b.get('#content').innerHTML, /일정으로 보여요/);
});

test('random sentences never give an impossible value without a mark', () => {
 const day = ['새벽 ', '아침 ', '오후 ', '밤 ', '어제 ', '오늘 ', '', '', '아까 ', '방금 '], time = ['1시 ', '3시 ', '7시 반 ', '11시 ', '12시 ', '20분 전 ', '', '2시간 전 ', '15:30 '];
 const event = ['분유 120', '분유 80 먹음', '모유 15분', '직수', '쉬', '응가', '기저귀 갈았어', '낮잠 40분', '잠들었어', '깼어', '잤어', '100 먹였어', '분유 120 타서 반만', '기저귀 없어', '소아과 예약'], join = [' ', ', ', '고 ', ' 그리고 '];
 let seed = 11;
 const pick = list => { seed = (seed * 16807) % 2147483647; return list[seed % list.length]; };
 for (let i = 0; i < 4000; i++) {
  let text = '';
  for (let k = 0, n = pick([1, 2, 3]); k < n; k++) text += (k ? pick(join) : '') + pick(day) + pick(time) + pick(event);
  const now = pick(['2026-12-25T14:00', '2026-12-25T03:20', '2027-01-01T00:05', '2026-12-25T23:55']), limit = new Date(new Date(now + ':00').getTime() + 10 * 60000);
  for (const {record: x, problems} of read(text, now).items) {
   if (problems.length) continue;
   assert.match(x.date, /^\d{4}-\d\d-\d\dT\d\d:\d\d$/, text);
   assert.ok(new Date(x.date + ':00') <= limit, `${now} ${text}`);
   if (x.end) assert.ok(x.end > x.date && new Date(x.end + ':00') <= limit, `${now} ${text}`);
   if (x.type === 'feeding') assert.ok(x.amount, text);
   if (x.type === 'diaper') assert.ok(x.category, text);
  }
 }
});
