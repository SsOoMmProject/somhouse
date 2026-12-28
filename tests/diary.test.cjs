'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {browser, family} = require('./helpers/browser.cjs');

const click = (b, dataset) => b.events.get('click')({target: {closest: () => ({dataset})}});
const submit = b => b.get('#form').onsubmit({preventDefault() {}, target: b.get('#form')});

test('a diary is written from the record page and shown by date, with what was typed kept as plain text', async () => {
 const server = family(), b = browser({server});
 await b.login();
 const today = b.eval('Somhouse.localDateTime().slice(0,10)');
 server.data.records.push({id: 'f', type: 'feeding', date: today + 'T09:00', category: '분유', amount: '120ml', memo: ''});
 await b.eval('refreshShared(true)');
 b.eval("page='records';render()");
 assert.match(b.get('#content').innerHTML, /data-record-tab="diary" aria-pressed="false">📖 일기/);
 await click(b, {add: 'diary'});
 assert.equal(b.get('#dialog').open, true);
 assert.match(b.get('#formtitle').textContent, /추가 · 일기/);
 const fields = b.get('#fields').innerHTML;
 assert.match(fields, new RegExp(`name="date" type="date" value="${today}"`));
 assert.match(fields, /<textarea name="text">/);
 assert.match(fields, /가족만 볼 수 있어요/);
 assert.doesNotMatch(fields, /data-diary-growth/, 'no growth link while the growth feature is off');
 b.get('#form').values = {date: today, title: '<i>첫</i> 뒤집기', text: '솜이가 <b>뒤집었어요</b>\n<img src=x onerror=alert(1)>'};
 await submit(b);
 const saved = server.data.records.find(x => x.type === 'diary');
 assert.deepEqual([saved.date, saved.title, saved.text], [today, '<i>첫</i> 뒤집기', '솜이가 <b>뒤집었어요</b>\n<img src=x onerror=alert(1)>']);
 assert.equal(b.get('#dialog').open, false);
 let html = b.get('#content').innerHTML;
 assert.match(html, /📖 &lt;i&gt;첫&lt;\/i&gt; 뒤집기/);
 assert.match(html, /솜이가 &lt;b&gt;뒤집었어요&lt;\/b&gt;<br>&lt;img src=x onerror=alert\(1\)&gt;/);
 assert.doesNotMatch(html, /<b>뒤집었어요|<i>첫|<img/);
 assert.match(html, /분유 · 120ml/, 'the everyday list keeps every record');
 await click(b, {recordTab: 'diary'});
 html = b.get('#content').innerHTML;
 assert.match(html, /data-record-tab="diary" aria-pressed="true"/);
 assert.match(html, /가족만 볼 수 있어요/);
 assert.match(html, /일기 1편/);
 assert.match(html, new RegExp(`${Number(today.slice(5, 7))}월 ${Number(today.slice(8))}일[^]*첫`));
 assert.doesNotMatch(html, /분유 · 120ml/, 'the diary tab shows diaries only');
 assert.match(html, /data-add="diary">📖 일기 쓰기/);
 await click(b, {recordTab: 'all'});
 assert.match(b.get('#content').innerHTML, /분유 · 120ml/);
});

test('diaries are listed newest day first, including old ones, and an empty diary is not saved', async () => {
 const server = family();
 server.data.records.push({id: 'a', type: 'diary', date: '2026-10-01', title: '', text: '처음 웃었어요'},
  {id: 'b', type: 'diary', date: '2026-11-20', title: '산책', text: '솜이와 산책'});
 const b = browser({server});
 await b.login();
 b.eval("page='records';filters.records={type:'diary'};render()");
 const html = b.get('#content').innerHTML;
 assert.ok(html.indexOf('11월 20일') < html.indexOf('10월 1일'), 'newest first, and older than a few days still shown');
 assert.match(html, /📖 일기<\/strong>[^]*처음 웃었어요/, 'a diary without a title still has a heading');
 const puts = () => b.calls.filter(x => x.options?.method === 'PUT').length, before = puts();
 b.eval("openForm('diary')");
 b.get('#form').values = {date: '2026-11-21', title: '제목만', text: '   '};
 await submit(b);
 assert.equal(puts(), before);
 assert.match(b.alerts.at(-1), /필수 항목/);
 // A saved diary opens again in the editor to be changed or deleted.
 await click(b, {action: 'edit', key: 'records', id: 'b'});
 assert.match(b.get('#formtitle').textContent, /수정 · 일기/);
 assert.match(b.get('#fields').innerHTML, /솜이와 산책<\/textarea>/);
 assert.equal(b.get('#delete-item').hidden, false);
});

test("another family phone sees the same diary, and a logged-out phone shows none", async () => {
 const server = family(), first = browser({server}), second = browser({server});
 await first.login('family1');
 await second.login('family2');
 first.eval("openForm('diary')");
 first.get('#form').values = {date: '2026-11-20', title: '가족 일기', text: '함께 보는 일기'};
 await submit(first);
 await second.eval('refreshShared(true)');
 second.eval("page='records';filters.records={type:'diary'};render()");
 assert.match(second.get('#content').innerHTML, /가족 일기[^]*함께 보는 일기/);
 second.eval("showLogin('로그아웃했어요.')");
 assert.equal(second.eval('data.records.length'), 0);
 assert.doesNotMatch(second.get('#content').innerHTML, /함께 보는 일기/);
});

test('the diary form links to height and weight only while the growth page is on', async () => {
 const b = browser({features: {growth: 'home'}});
 await b.login();
 b.eval("openForm('diary')");
 assert.doesNotMatch(b.get('#fields').innerHTML, /data-diary-growth/, 'turned on but no growth page yet');
 b.eval("SomhouseFeatures.register({id:'growth',pages:{growth:{title:'성장 기록',view:()=>'<h1>성장</h1>'}}})");
 b.eval("openForm('diary')");
 assert.match(b.get('#fields').innerHTML, /data-diary-growth="1">📏 키·몸무게도 적기/);
 // Something typed is not dropped without asking.
 b.get('#fields [name="text"]').value = '쓰던 일기';
 b.context.confirm = () => false;
 await click(b, {diaryGrowth: '1'});
 assert.equal(b.get('#dialog').open, true);
 assert.notEqual(b.context.location.hash, 'growth');
 b.context.confirm = () => true;
 await click(b, {diaryGrowth: '1'});
 assert.equal(b.get('#dialog').open, false);
 assert.equal(b.context.location.hash, 'growth');
});

test('a saved diary opened and left unchanged goes to growth without asking, and a running save is not left', async () => {
 const server = family();
 server.data.records.push({id: 'b', type: 'diary', date: '2026-11-20', title: '산책', text: '솜이와 산책'});
 const b = browser({server, features: {growth: 'home'}});
 await b.login();
 b.eval("SomhouseFeatures.register({id:'growth',pages:{growth:{title:'성장 기록',view:()=>'<h1>성장</h1>'}}})");
 b.eval("page='records';filters.records={type:'diary'};render()");
 await click(b, {action: 'edit', key: 'records', id: 'b'});
 // The fake page does not read values out of innerHTML, so set what a real form would show.
 b.get('#fields [name="title"]').value = '산책';
 b.get('#fields [name="text"]').value = '솜이와 산책';
 b.get('#fields [name="date"]').value = '2026-11-20';
 let asked = 0;
 b.context.confirm = () => { asked++; return false; };
 b.eval('busy=true');
 await click(b, {diaryGrowth: '1'});
 assert.equal(b.get('#dialog').open, true, 'stays open while saving');
 assert.notEqual(b.context.location.hash, 'growth');
 b.eval('busy=false');
 await click(b, {diaryGrowth: '1'});
 assert.equal(asked, 0);
 assert.equal(b.get('#dialog').open, false);
 assert.equal(b.context.location.hash, 'growth');
 // A changed date on a saved diary still asks first.
 b.context.location.hash = '';
 await click(b, {action: 'edit', key: 'records', id: 'b'});
 b.get('#fields [name="date"]').value = '2026-11-21';
 await click(b, {diaryGrowth: '1'});
 assert.equal(asked, 1);
 assert.equal(b.get('#dialog').open, true);
});

test('reset inside the diary tab clears the search but stays on the diary tab', async () => {
 const server = family();
 server.data.records.push({id: 'b', type: 'diary', date: '2026-11-20', title: '산책', text: '솜이와 산책'});
 const b = browser({server});
 await b.login();
 b.eval("page='records';filters.records={type:'diary',query:'없는말',from:'2026-11-01'};render()");
 await click(b, {reset: 'records'});
 assert.deepEqual(JSON.parse(b.eval('JSON.stringify(filters.records)')), {type: 'diary'});
 assert.match(b.get('#content').innerHTML, /data-record-tab="diary" aria-pressed="true"/);
 assert.match(b.get('#content').innerHTML, /솜이와 산책/);
 b.eval("filters.records={type:'feeding',query:'분유'};render()");
 await click(b, {reset: 'records'});
 assert.deepEqual(JSON.parse(b.eval('JSON.stringify(filters.records)')), {}, 'other tabs reset fully as before');
});
