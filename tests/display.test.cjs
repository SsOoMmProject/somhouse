const {test}=require('node:test');
const assert=require('node:assert/strict');
const {view,when}=require('../display.js');
const NOW='2026-12-27T15:00';
const data=(records=[],more={})=>({now:NOW+':00',records,plans:[],alarm:null,note:'',...more});
const feed=(date,amount='120ml',category='분유')=>({type:'feeding',date,category,amount});
test('the tiles say how long ago the baby ate, slept and was changed',()=>{
 const v=view(data([feed('2026-12-27T12:30'),{type:'sleep',date:'2026-12-27T13:00',end:'2026-12-27T14:10',category:'낮잠'},{type:'diaper',date:'2026-12-27T09:00',category:'대변'},{type:'diaper',date:'2026-12-27T14:20',category:'소변'}]),NOW);
 assert.deepEqual(v.tiles.map(x=>x.head),['2시간 30분 전','50분','40분 전']);
 assert.equal(v.tiles[0].what,'12:30 · 분유 120ml');assert.equal(v.tiles[1].name,'☀️ 깨어 있음');assert.equal(v.tiles[1].what,'낮잠 1시간 10분 · 13:00~14:10');assert.equal(v.tiles[2].hint,'마지막 대변 09:00');
});
test('a sleep without a wake time is shown as asleep for 16 hours only',()=>{
 const sleep=date=>view(data([{type:'sleep',date,category:'낮잠'}]),NOW).tiles[1];
 assert.equal(sleep('2026-12-27T14:15').name,'😴 자는 중');assert.equal(sleep('2026-12-27T14:15').head,'45분째');assert.equal(sleep(NOW).head,'방금 잠듦');
 assert.equal(sleep('2026-12-26T20:00').head,'깬 시각 미입력');
});
test('no records and records from the future do not break the screen',()=>{
 assert.deepEqual(view(data(),NOW).tiles.map(x=>x.head),['기록 없음','기록 없음','기록 없음']);
 assert.equal(view(data([feed('2026-12-27T15:30')]),NOW).tiles[0].head,'기록 없음');assert.equal(view(data([feed(NOW)]),NOW).tiles[0].head,'방금');
});
test('the feeding alarm comes before the guess from the average gap',()=>{
 const records=['03:00','06:00','09:00','12:00'].map(t=>feed('2026-12-27T'+t));
 assert.equal(view(data(records),NOW).tiles[0].hint,'다음 예상 15:00 무렵');assert.equal(view(data(records,{alarm:'2026-12-27T15:20'}),NOW).tiles[0].hint,'⏰ 밥 알람 15:20');
});
test('plans that are over disappear, running and all-day ones stay, and the note keeps its line',()=>{
 const plans=[{date:'2026-12-25',end:'2026-12-28',allDay:true,title:'여행'},{date:'2026-12-27T10:00',end:'2026-12-27T11:00',allDay:false,title:'지난 일'},{date:'2026-12-27T14:30',end:'2026-12-27T15:30',allDay:false,title:'진행 중'},{date:'2026-12-28',end:'2026-12-28',allDay:true,title:'종일'},{date:'2026-12-30T09:30',title:'검진'}];
 assert.deepEqual(view(data([],{plans,note:'분유\n주문함'}),NOW).plans,[['진행 중','여행'],['14:30','진행 중'],['내일','종일'],['📝','분유 주문함']]);
 assert.deepEqual(view(data([],{plans}),NOW).plans[3],['12/30 09:30','검진']);assert.match(view(data(),NOW).plans[0][1],/예정된 일정이 없어요/);
});
test('today is added up, and the screen is dark from 20:00 to 07:00',()=>{
 const v=view(data([feed('2026-12-26T23:00'),feed('2026-12-27T08:00'),feed('2026-12-27T11:00','15분','모유'),{type:'diaper',date:'2026-12-27T08:10',category:'둘 다'}]),NOW);
 assert.deepEqual(v.today,[['🍼','2회 · 120ml · 직수 15분'],['😴','기록 없음'],['🧷','1회 (소변 1 · 대변 1)']]);
 assert.equal(v.day,'12월 27일 일요일');assert.deepEqual(['06:59','07:00','19:59','20:00'].map(t=>view(data(),'2026-12-27T'+t).night),[true,false,false,true]);
 assert.equal(when('2026-12-26T21:05',NOW),'어제 21:05');
});
