const {test}=require('node:test');
const assert=require('node:assert/strict');
const {browser,family}=require('./helpers/browser.cjs');
test('corrupt legacy source is preserved while shared records remain usable',async()=>{
 const b=browser({raw:'{broken'});await b.login();
 assert.equal(b.local.get('somhouse-v1'),'{broken');assert.equal(b.eval('sharedReady'),true);
 assert.equal(b.calls.filter(x=>x.url.endsWith('/api/merge')).length,0);
 assert.ok(b.get('#connection-status').textContent.includes('원본은 보존'));
});
test('blocked legacy reads never cause a destructive replacement',async()=>{
 const raw=JSON.stringify({records:[],schedule:[],shopping:[{id:'original',title:'원본',quantity:'1'}]});
 const b=browser({raw});b.blockRead();await b.login();
 assert.equal(b.local.get('somhouse-v1'),raw);assert.equal(b.eval('sharedReady'),true);
 assert.equal(b.calls.filter(x=>x.url.endsWith('/api/merge')).length,0);
});
test('shared mutations work even when local storage writes are unavailable',async()=>{
 const b=browser();b.blockWrite();const original=b.local.get('somhouse-v1');await b.login();
 assert.equal(await b.eval("changeItem('shopping',{id:'server',title:'서버 저장',quantity:'1'})"),true);
 assert.equal(b.local.get('somhouse-v1'),original);assert.equal(b.eval('data.shopping[0].id'),'server');
});
test('source links appear for the signed-in family and disappear on logout',async()=>{
 const server=family();
 server.sources={tasks:'https://tasks.google.com/',sheet:'https://docs.google.com/spreadsheets/d/test-sheet/edit',
                 calendar:'https://calendar.google.com/calendar/'};
 const view=browser({server}), links=view.get('#raw-sources');
 assert.equal(links.hidden,true);
 await view.login();
 assert.equal(links.hidden,false);
 assert.match(links.innerHTML,/https:\/\/docs\.google\.com\/spreadsheets\/d\/test-sheet\/edit/);
 assert.match(links.innerHTML,/https:\/\/tasks\.google\.com\//);
 assert.match(links.innerHTML,/https:\/\/calendar\.google\.com\/calendar\//);
 view.eval("showLogin('로그아웃했어요.')");
 assert.equal(links.hidden,true);
 assert.equal(links.innerHTML,'');
});

test('Google failures are visible after polling and cleared on logout',async()=>{
 const server=family();
 server.googleStatus={auth_state:'reconnect_required',review:2,services:{sheets:{pending:3,retrying:1,failed:1,last_success:null}}};
 const b=browser({server});await b.login();
 assert.match(b.get('#google-status').innerHTML,/재연결이 필요/);
 assert.match(b.get('#google-status').innerHTML,/실패 1건/);
 assert.match(b.get('#google-status').innerHTML,/음성·캘린더 입력 2건/);
 server.googleStatus={auth_state:'ready',review:0,services:{}};
 await b.eval('refreshShared(true)');
 assert.doesNotMatch(b.get('#google-status').innerHTML,/재연결이 필요/);
 b.eval("showLogin('로그아웃')");
 assert.equal(b.get('#google-status').hidden,true);
 assert.equal(b.get('#google-status').innerHTML,'');
});

test('feeding statistics render both periods without a manual sync action',async()=>{
 const b=browser();await b.login();
 b.eval("page='stats';render()");
 assert.match(b.get('#content').innerHTML,/최근 7일/);
 // One row per day in each of the feeding, sleep and diaper tables.
 assert.equal((b.get('#content').innerHTML.match(/scope="row"/g)||[]).length,3*7);
 await b.events.get('click')({target:{closest:()=>({dataset:{statsDays:'30'}})}});
 assert.match(b.get('#content').innerHTML,/최근 30일/);
 assert.equal((b.get('#content').innerHTML.match(/scope="row"/g)||[]).length,3*30);
 assert.doesNotMatch(b.get('#content').innerHTML,/시트 동기화/);
});

test('recent feeding button saves at once, and the toast undoes or edits it',async()=>{
 const server=family();
 const b=browser({server});
 server.data.records.push({id:'old',type:'feeding',date:'2026-01-01T09:00',category:'분유',amount:'120ml',memo:''},
  {id:'nap',type:'sleep',date:b.eval('Somhouse.localDateTime(new Date(Date.now()-3600000))'),end:'',category:'낮잠',memo:''});
 await b.login();
 b.eval("page='home';render()");
 assert.match(b.get('#content').innerHTML,/data-repeat-category="분유" data-repeat-amount="120ml"/);
 const click=dataset=>b.events.get('click')({target:{closest:()=>({dataset})}});
 await click({repeatCategory:'분유',repeatAmount:'120ml'});
 assert.equal(b.get('#dialog').open,false);
 const saved=server.data.records.find(x=>x.type==='feeding'&&x.id!=='old');
 assert.equal(saved.amount,'120ml');assert.notEqual(saved.date,'2026-01-01T09:00');
 assert.equal(server.data.records.find(x=>x.id==='nap').end,saved.date);  // the feeding ended the open nap
 assert.match(b.get('#toast').innerHTML,/🍼 분유 120ml 저장했어요 · 낮잠 끝냄<\/span><button type="button" class="plain small" data-toast="0">되돌리기/);
 await click({toast:'0'});
 assert.equal(server.data.records.some(x=>x.id===saved.id),false);
 assert.equal(server.data.records.find(x=>x.id==='nap').end,'');  // undo reopens the nap
 await click({repeatCategory:'분유',repeatAmount:'120ml'});
 await click({toast:'1'});
 assert.equal(b.get('#dialog').open,true);
 assert.match(b.get('#formtitle').textContent,/수정/);
});

test('diaper changes take one tap and show on home, records and day totals',async()=>{
 const server=family(),b=browser({server});await b.login();b.eval("page='home';render()");
 const click=dataset=>b.events.get('click')({target:{closest:()=>({dataset})}});
 assert.match(b.get('#content').innerHTML,/🧷 마지막 기저귀<\/p><strong>기록 없음/);
 await click({diaper:'둘 다'});
 const diaper=server.data.records.find(x=>x.type==='diaper');
 assert.equal(diaper.category,'둘 다');
 const html=b.get('#content').innerHTML;
 assert.match(html,/🧷 마지막 기저귀<\/p><strong>방금<\/strong><span>[0-9:]+ · 💧💩 둘 다/);
 assert.match(html,/🧷 기저귀 1회 \(소변 1 · 대변 1\)/);
 assert.match(b.get('#toast').innerHTML,/💧💩 기저귀 둘 다 저장했어요/);
 await click({diaper:'설사'});  // not a kind: nothing happens
 assert.equal(server.data.records.filter(x=>x.type==='diaper').length,1);
 b.eval("page='records';render()");
 assert.match(b.get('#content').innerHTML,/💧💩 기저귀 · 둘 다/);
 assert.match(b.get('#content').innerHTML,/data-add="diaper">기저귀 추가/);
});

test('play and tummy time take one tap on home, then their times and memo can be edited',async()=>{
 const server=family(),b=browser({server});await b.login();b.eval("page='home';render()");
 const click=dataset=>b.events.get('click')({target:{closest:()=>({dataset})}});
 let html=b.get('#content').innerHTML;
 assert.match(html,/🧸 마지막 활동<\/p><strong>기록 없음/);
 assert.match(html,/data-activity="놀이">🧸 놀이<\/button><button class="secondary small" data-activity="터미타임">🐢 터미타임<\/button><button class="secondary small" data-activity="기타">✨ 기타/);
 assert.match(html,/오늘 터미타임 0분<\/span>/);
 const before=b.eval('Somhouse.localDateTime()');
 await click({activity:'터미타임'});
 const saved=server.data.records.find(x=>x.type==='activity'),after=b.eval('Somhouse.localDateTime()');
 assert.equal(b.get('#dialog').open,false);
 assert.deepEqual([saved.category,saved.end,saved.memo],['터미타임','','']);
 assert.ok(saved.date>=before&&saved.date<=after);  // saved at the moment of the tap
 html=b.get('#content').innerHTML;
 assert.match(html,/🧸 마지막 활동<\/p><strong>방금<\/strong><span>[0-9:]+ · 🐢 터미타임<\/span>/);
 assert.match(html,/오늘 터미타임 0분 · 1회 \(끝 시각 없는 1회 빼고\)/);
 assert.match(html,/🧸 활동 1회 \(터미타임 1회\)/);
 assert.match(b.get('#toast').innerHTML,/🐢 터미타임 저장했어요/);
 await click({activity:'목욕'});  // not a kind: nothing happens
 assert.equal(server.data.records.filter(x=>x.type==='activity').length,1);
 // The toast's edit opens the form with start, end and memo.
 await click({toast:'1'});
 assert.equal(b.get('#dialog').open,true);
 assert.match(b.get('#formtitle').textContent,/수정 · 놀이·터미타임/);
 const fields=b.get('#fields').innerHTML;
 assert.match(fields,/시작 시각 \*<input name="date" type="datetime-local"/);
 assert.match(fields,/끝 시각 \(선택\)<input name="end" type="datetime-local"/);
 assert.match(fields,/<option >놀이<\/option><option selected>터미타임<\/option><option >기타<\/option>/);
 const end=b.eval(`(()=>{const [d,t]='${saved.date}'.split('T'),[y,m,dd]=d.split('-').map(Number),[h,mi]=t.split(':').map(Number);return Somhouse.localDateTime(new Date(y,m-1,dd,h,mi+15));})()`);
 b.get('#form').values={date:saved.date,end:saved.date,category:'터미타임',memo:'<매트>'};
 await b.get('#form').onsubmit({preventDefault(){},target:b.get('#form')});
 assert.match(b.alerts.at(-1),/끝 시각은 시작 시각보다 늦게/);
 assert.equal(server.data.records.find(x=>x.id===saved.id).end,'');
 b.get('#form').values={date:saved.date,end,category:'터미타임',memo:'<매트>'};
 await b.get('#form').onsubmit({preventDefault(){},target:b.get('#form')});
 assert.deepEqual([server.data.records.find(x=>x.id===saved.id).end,server.data.records.find(x=>x.id===saved.id).memo],[end,'<매트>']);
 b.eval("page='home';render()");
 assert.match(b.get('#content').innerHTML,/오늘 터미타임 15분 · 1회<\/span>/);
 b.eval("page='records';render()");
 html=b.get('#content').innerHTML;
 assert.match(html,/🐢 활동 · 터미타임 · [0-9:]+~[0-9: -]+ \(15분\)/);
 assert.match(html,/&lt;매트&gt;/);assert.doesNotMatch(html,/<매트>/);
 assert.match(html,/🧸 활동 1회 \(터미타임 1회 · 15분\)/);
 assert.match(html,/data-add="activity">활동 추가/);
 assert.match(html,/<option value="activity" >놀이·터미타임<\/option>/);
});

test('activities join the 7-day pattern and the calendar day details',async()=>{
 const server=family(),b=browser({server});
 const today=b.eval('Somhouse.localDateTime().slice(0,10)'),yesterday=b.eval(`Somhouse.addDays('${today}',-1)`);
 server.data.records.push({id:'a1',type:'activity',date:yesterday+'T12:00',end:yesterday+'T12:20',category:'놀이',memo:''},
  {id:'a2',type:'activity',date:yesterday+'T18:00',end:'',category:'터미타임',memo:''});
 await b.login();b.eval("page='stats';render()");
 const html=b.get('#content').innerHTML;
 assert.match(html,/<span class="lg activity"><\/span>놀이·터미타임/);
 const rows=html.split('class="pt-row"');
 assert.match(rows[2],/어제/);
 assert.match(rows[2],/class="pt-activity" style="left:50.00%" data-action="edit" data-key="records" data-id="a1" title="활동 12:00 놀이"/);
 assert.match(rows[2],/class="pt-activity" style="left:75.00%" [^>]*data-id="a2"/);
 assert.match(rows[1],/기록 없음/);
 b.eval(`calendarDay='${yesterday}';page='schedule';render()`);
 const board=b.get('#dashboard').innerHTML;
 assert.match(board,/<h4>🧸 활동 2회<\/h4><p>12:00~12:20 \(20분\) · 🧸 놀이 <button class="plain small" data-action="edit" data-key="records" data-id="a1">/);
 assert.match(board,/<p>18:00 · 🐢 터미타임 /);
});

test('milk is a feeding kind measured in ml',async()=>{
 const server=family();
 server.data.records.push({id:'u',type:'feeding',date:'2026-11-17T07:12',category:'기타',amount:'100ml',memo:'',confirm:'category'});
 const b=browser({server});await b.login();
 b.eval("page='home';render()");
 assert.match(b.get('#content').innerHTML,/data-confirm-id="u" data-confirm-category="우유">우유<\/button>/);
 b.eval("openForm('feeding')");
 assert.match(b.get('#fields').innerHTML,/<option >혼합<\/option><option >우유<\/option><option >기타<\/option>/);
 assert.equal(b.eval("amountField('우유','')").includes('<span class="unit">ml</span>'),true);
 assert.equal(b.eval("lastAmount('우유')"),'100');
 const asked=[];b.context.confirm=text=>{asked.push(text);return true;};
 const now=b.eval('Somhouse.localDateTime()');
 b.get('#form').values={date:now,category:'우유',amount:'150',memo:''};
 await b.get('#form').onsubmit({preventDefault(){},target:b.get('#form')});
 assert.equal(asked.length,0);
 const milk=server.data.records.find(x=>x.category==='우유');
 assert.equal(milk.amount,'150ml');
 assert.equal(b.eval("lastAmount('우유')"),'150');
 b.eval("page='records';render()");
 assert.match(b.get('#content').innerHTML,/🥛 우유 · 150ml/);
 assert.equal(b.eval(`Somhouse.rangeSummary(data.records,'${now.slice(0,10)}','${now.slice(0,10)}').volume`),150);
});

test('breastfeeding timer runs on home, and the handoff note is one line for the next caregiver',async()=>{
 const server=family(),b=browser({server});await b.login();b.eval("page='home';render()");
 const click=dataset=>b.events.get('click')({target:{closest:()=>({dataset})}});
 assert.match(b.get('#content').innerHTML,/data-timer="start" data-side="좌">🤱 왼쪽부터/);
 await click({timer:'start',side:'우'});
 let html=b.get('#content').innerHTML;
 assert.match(html,/🤱 직수 중 · <b>우<\/b>/);
 assert.match(html,/data-timer="switch">⇄ 왼쪽으로/);
 await click({timer:'switch'});
 assert.match(b.get('#content').innerHTML,/직수 중 · <b>좌<\/b>/);
 await click({timer:'finish'});
 assert.match(b.get('#content').innerHTML,/🤱 왼쪽부터/);
 assert.match(b.get('#toast').innerHTML,/🤱 직수 15분 저장했어요 \(좌 8분 · 우 7분\)/);
 assert.ok(server.data.records.some(x=>x.id==='timer-1'));
 // Handoff note: written with a prompt, shown with who and when, cleared after a confirm.
 assert.match(b.get('#content').innerHTML,/data-handoff="edit">＋ 다음 사람에게 전달 메모/);
 b.context.prompt=()=>'10시에 해열제 먹였어요';
 await click({handoff:'edit'});
 assert.match(b.get('#content').innerHTML,/📝 10시에 해열제 먹였어요 <span class="caption">— family1 10:00/);
 await click({handoff:'clear'});
 assert.equal(server.settings.handoff,null);
});

test('the stats page draws the last 7 days with a sleep across midnight on both days',async()=>{
 const server=family(),b=browser({server});
 const today=b.eval('Somhouse.localDateTime().slice(0,10)'),yesterday=b.eval(`Somhouse.addDays('${today}',-1)`);
 server.data.records.push({id:'night',type:'sleep',date:yesterday+'T23:30',end:today+'T01:00',category:'밤잠',memo:''},
  {id:'f1',type:'feeding',date:today+'T00:00',category:'분유',amount:'90ml',memo:''},
  {id:'d1',type:'diaper',date:yesterday+'T12:00',category:'소변',memo:''});
 await b.login();b.eval("page='stats';render()");
 const html=b.get('#content').innerHTML;
 assert.match(html,/<h1>통계<\/h1><div class="actions report-link">.*?<\/div><section class="card pattern"><h2>최근 7일 하루 흐름<\/h2>/);
 const rows=html.split('class="pt-row"');
 assert.match(rows[1],/오늘/);assert.match(rows[1],/class="pt-sleep" style="left:0.00%;width:4.17%" data-action="edit" data-key="records" data-id="night"/);
 assert.match(rows[1],/class="pt-feed" style="left:0.00%" [^>]*data-id="f1"/);
 assert.match(rows[2],/어제/);assert.match(rows[2],/class="pt-sleep" style="left:97.92%;width:2.08%" [^>]*data-id="night"/);
 assert.match(rows[2],/class="pt-diaper" style="left:50.00%" [^>]*data-id="d1"/);
 assert.match(rows[3],/기록 없음/);
});

test('healthy Google status is one folded line at the bottom of home, problems go to the top',async()=>{
 const server=family();
 server.googleStatus={auth_state:'ready',review:0,errors:[],services:{
  sheets:{pending:0,retrying:0,failed:0,last_success:'2026-11-16T12:03:44'},
  tasks:{pending:1,retrying:0,failed:0,last_success:'2026-11-16T11:00:00'}}};
 const b=browser({server});await b.login();b.eval("page='home';render()");
 const status=b.get('#google-status');
 assert.equal(status.hidden,true);
 const html=b.get('#content').innerHTML;
 assert.match(html,/<details class="google-footer"><summary>🟢 Google 연동 정상 · 전송 대기 1건 · 마지막 전송 12:03<\/summary>/);
 assert.ok(html.indexOf('google-footer')>html.indexOf('summary-cards'));
 server.googleStatus={...server.googleStatus,services:{sheets:{pending:0,retrying:0,failed:2,last_success:null}}};
 await b.eval('refreshShared(true)');
 assert.equal(status.hidden,false);
 assert.match(status.innerHTML,/<strong>Google 연동 상태<\/strong><ul>/);
 assert.match(status.innerHTML,/실패 2건/);
 assert.doesNotMatch(b.get('#content').innerHTML,/google-footer/);
});

test('unit-less feedings show no preset and ask before saving',async()=>{
 const server=family();
 server.data.records.push({id:'t1',type:'feeding',date:'2026-01-01T09:00',category:'모유',amount:'2',memo:''});
 const b=browser({server});await b.login();
 b.eval("page='home';render()");
 assert.doesNotMatch(b.get('#content').innerHTML,/data-repeat-category/);
 const asked=[];b.context.confirm=text=>{asked.push(text);return false;};
 // 모유 is typed as a number and saved in minutes; 분유 in ml.
 b.eval("openForm('feeding')");
 b.get('#form').values={date:'2026-01-02T09:00',category:'모유',amount:'3',memo:''};
 await b.get('#form').onsubmit({preventDefault(){},target:b.get('#form')});
 assert.equal(asked.length,0);assert.ok(b.server.data.records.some(x=>x.amount==='3분'));
 b.eval("openForm('feeding')");
 b.get('#form').values={date:'2026-01-02T10:00',category:'분유',amount:'130',memo:''};
 await b.get('#form').onsubmit({preventDefault(){},target:b.get('#form')});
 assert.ok(b.server.data.records.some(x=>x.amount==='130ml'));
 // 기타 stays free text and still asks about a missing unit.
 b.eval("openForm('feeding')");
 b.get('#form').values={date:'2026-01-02T11:00',category:'기타',amount:'3',memo:''};
 const before=b.calls.length;
 await b.get('#form').onsubmit({preventDefault(){},target:b.get('#form')});
 assert.equal(asked.length,1);assert.match(asked[0],/단위가 없어요/);
 assert.equal(b.calls.length,before);
 b.get('#form').values.amount='60ml';
 await b.get('#form').onsubmit({preventDefault(){},target:b.get('#form')});
 assert.equal(asked.length,1);
 assert.ok(b.server.data.records.some(x=>x.amount==='60ml'));
});

test('review inputs can be saved from a prefilled form or dismissed on the web',async()=>{
 const server=family();
 const entry=(key,title)=>({key,source:'Calendar',title,when:'2026-11-17T07:12',status:'확인 필요',suggest:{category:'기타',amount:'100ml'}});
 server.googleStatus={auth_state:'ready',review:2,errors:[],services:{},review_items:[entry('calendar:a','수유 100미리 병원'),entry('tasks:b','솜하우스 수유 조금')]};
 const b=browser({server});await b.login();
 assert.equal(b.get('#google-status').hidden,true);
 b.eval("page='home';render()");
 assert.match(b.get('#content').innerHTML,/⚠️ 확인할 것 2건<\/h2><h3>저장하지 못한 음성·캘린더 입력 · 2건<\/h3>[^]*data-review-key="calendar:a" data-review-action="save"/);
 b.eval("page='review';render()");
 const html=b.get('#content').innerHTML;
 assert.match(html,/수유 100미리 병원/);assert.match(html,/data-review-key="tasks:b" data-review-action="dismiss"/);
 const click=dataset=>b.events.get('click')({target:{closest:()=>({dataset})}});
 await click({reviewKey:'calendar:a',reviewAction:'save'});
 assert.equal(b.get('#dialog').open,true);
 assert.match(b.get('#formtitle').textContent,/확인 필요 정정/);
 assert.match(b.get('#fields').innerHTML,/name="date" type="datetime-local" value="2026-11-17T07:12"/);
 assert.match(b.get('#fields').innerHTML,/name="amount" type="text" inputmode="text" value="100ml"/);
 assert.match(b.get('#fields').innerHTML,/음성 원문: 수유 100미리 병원/);
 b.get('#form').values={date:'2026-11-17T07:12',category:'분유',amount:'100ml',memo:''};
 await b.get('#form').onsubmit({preventDefault(){},target:b.get('#form')});
 assert.deepEqual(server.reviews.map(x=>[x.key,x.action,x.kind,x.item?.amount]),[['calendar:a','save','records','100ml']]);
 assert.equal(b.eval('data.records.length'),1);
 assert.equal(b.calls.filter(x=>x.options?.method==='PUT').length,0);
 b.get('#dialog').open=false;b.eval("reviewKey=''");
 await click({reviewKey:'tasks:b',reviewAction:'dismiss'});
 assert.deepEqual(server.reviews.at(-1),{key:'tasks:b',action:'dismiss'});
 assert.match(b.get('#content').innerHTML,/확인할 입력이 없어요/);
 // An ordinary add after a review still goes through the normal save path.
 b.eval("openForm('feeding')");
 b.get('#form').values={date:'2026-11-17T09:00',category:'분유',amount:'90ml',memo:''};
 await b.get('#form').onsubmit({preventDefault(){},target:b.get('#form')});
 assert.equal(b.calls.filter(x=>x.options?.method==='PUT').length,1);
});

test('voice and calendar help appears only when the Calendar intake is connected',async()=>{
 const plain=browser();await plain.login();plain.eval("page='home';render()");
 assert.doesNotMatch(plain.get('#content').innerHTML,/voice-help/);
 const server=family();server.sources={calendar:'https://calendar.google.com/calendar/'};
 const b=browser({server});await b.login();b.eval("page='home';render()");
 assert.doesNotMatch(b.get('#content').innerHTML,/voice-help/);
 b.eval("page='records';render()");
 assert.match(b.get('#content').innerHTML,/<details class="voice-help">/);
 assert.match(b.get('#content').innerHTML,/수유 100ml/);
});

test('unclear feeding kinds are settled with one tap, learned, and can be forgotten',async()=>{
 const server=family();server.sources={calendar:'https://calendar.google.com/calendar/'};
 server.data.records.push(
  {id:'a',type:'feeding',date:'2026-11-17T07:12',category:'기타',amount:'100ml',memo:'음성 원문: 부유 100ml',confirm:'category',heard:'부유'},
  {id:'b',type:'feeding',date:'2026-11-17T09:00',category:'기타',amount:'80ml',memo:'',confirm:'category'},
  {id:'c',type:'feeding',date:'2026-11-17T10:00',category:'분유',amount:'120ml',memo:''});
 const b=browser({server});await b.login();b.eval("page='home';render()");
 let html=b.get('#content').innerHTML;
 assert.match(html,/종류만 골라 주세요 · 2건/);assert.match(html,/들린 말 ‘부유’/);
 assert.match(html,/data-confirm-id="a" data-confirm-category="분유"/);
 assert.doesNotMatch(html,/data-confirm-id="c"/);
 const click=dataset=>b.events.get('click')({target:{closest:()=>({dataset})}});
 await click({confirmId:'a',confirmCategory:'분유'});
 assert.deepEqual(server.confirms,[{id:'a',category:'분유'}]);
 assert.match(b.get('#connection-status').textContent,/‘부유’는 분유로 기억/);
 html=b.get('#content').innerHTML;
 assert.match(html,/종류만 골라 주세요 · 1건/);
 b.eval("page='records';render()");assert.match(b.get('#content').innerHTML,/‘부유’→분유 <button class="plain" data-forget="부유">잊기/);b.eval("page='home';render()");
 await click({confirmId:'b',confirmCategory:'주스'});
 assert.equal(server.confirms.length,1);
 await click({confirmId:'b',confirmCategory:'기타'});
 assert.doesNotMatch(b.get('#content').innerHTML,/종류만 골라 주세요/);
 await click({forget:'부유'});
 assert.deepEqual(server.confirms.at(-1),{forget:'부유'});
 assert.doesNotMatch(b.get('#content').innerHTML,/data-forget/);
 // Editing a flagged feeding in the form also counts as checked.
 server.data.records.push({id:'d',type:'feeding',date:'2026-11-17T11:00',category:'기타',amount:'60ml',memo:'',confirm:'category',heard:'머유'});
 await b.eval('refreshShared(true)');
 b.eval("openForm('feeding',data.records.find(x=>x.id==='d'))");
 b.get('#form').values={date:'2026-11-17T11:00',category:'모유',amount:'60ml',memo:''};
 await b.get('#form').onsubmit({preventDefault(){},target:b.get('#form')});
 const saved=server.data.records.find(x=>x.id==='d');
 assert.equal(saved.category,'모유');assert.equal('confirm' in saved,false);assert.equal(saved.heard,'머유');
 assert.match(b.get('#connection-status').textContent,/‘머유’는 모유로 기억/);
 // A wrong pick is fixed by editing again: the remembered word follows the record.
 b.get('#dialog').open=false;
 b.eval("openForm('feeding',data.records.find(x=>x.id==='d'))");
 b.get('#form').values={date:'2026-11-17T11:00',category:'분유',amount:'60ml',memo:''};
 await b.get('#form').onsubmit({preventDefault(){},target:b.get('#form')});
 assert.equal(b.eval('shared.aliases["머유"]'),'분유');
 assert.match(b.get('#connection-status').textContent,/‘머유’는 분유로 기억/);
 // Saving again without changing the kind does not repeat the notice.
 b.get('#dialog').open=false;
 b.eval("openForm('feeding',data.records.find(x=>x.id==='d'))");
 b.get('#form').values={date:'2026-11-17T11:00',category:'분유',amount:'70ml',memo:''};
 await b.get('#form').onsubmit({preventDefault(){},target:b.get('#form')});
 assert.doesNotMatch(b.get('#connection-status').textContent,/기억할게요/);
});

test('review cards explain why an input waits and name their buttons by situation',async()=>{
 const server=family();
 const entry=(key,title,status,suggest)=>({key,source:'Calendar',title,when:'2026-11-17T15:40',status,suggest});
 server.googleStatus={auth_state:'ready',review:3,errors:[],services:{},review_items:[
  entry('calendar:a','뷰유','확인 필요',{category:'분유',amount:''}),
  entry('calendar:b','수유 100미리 병원','확인 필요',{category:'기타',amount:'100ml'}),
  entry('calendar:c','뷰유 10미리','웹 기록 유지',{category:'분유',amount:'10ml'})]};
 const b=browser({server});await b.login();b.eval("page='review';render()");
 const html=b.get('#content').innerHTML;
 assert.doesNotMatch(html,/수유로 저장/);
 assert.match(html,/추정 분유<br>양이 없어서 저장하지 않았어요/);
 assert.match(html,/추정 100ml<br>내용을 확실히 알 수 없어/);
 assert.match(html,/data-review-key="calendar:a" data-review-action="save">내용 확인하고 저장/);
 assert.match(html,/추정 분유 10ml<br>웹에서 고친 기록과 캘린더 일정의 내용이 서로 달라요/);
 assert.match(html,/data-review-key="calendar:c" data-review-action="save">캘린더 내용으로 고치기/);
 assert.match(html,/data-review-key="calendar:c" data-review-action="dismiss">지금 기록 그대로 두기/);
 await b.events.get('click')({target:{closest:()=>({dataset:{reviewKey:'calendar:a',reviewAction:'save'}})}});
 assert.match(b.get('#fields').innerHTML,/<option selected>분유<\/option>/);
 assert.match(b.get('#fields').innerHTML,/name="amount" type="text" inputmode="decimal" value=""/);
});

test('the family calendar lives on the schedule page and shows feedings, schedules, dated shopping and Google events',async()=>{
 const server=family();const today=new Date();const pad=n=>String(n).padStart(2,'0');
 const key=`${today.getFullYear()}-${pad(today.getMonth()+1)}-${pad(today.getDate())}`;
 server.data.records.push({id:'a',type:'feeding',date:key+'T00:01',category:'분유',amount:'100ml',memo:'음성 원문: 뷰유'});
 server.data.schedule.push({id:'s1',date:key+'T19:00',title:'저녁 약속',who:'엄마',memo:''},{id:'s2',date:key+'T08:00',title:'소아과',memo:''});
 server.data.shopping.push({id:'p1',title:'기저귀',quantity:'1팩',date:key,done:'no'},{id:'p2',title:'물티슈',quantity:'2개',done:'no'});
 server.calendarEvents=[{id:'g1',date:key+'T18:30',end:key+'T20:00',allDay:false,title:'아빠 회식',link:'https://www.google.com/calendar/event?eid=x'},{id:'g2',date:key,end:key,allDay:true,title:'<b>휴가</b>',link:''}];
 const b=browser({server});await b.login();b.eval("page='home';render()");
 let html=b.get('#content').innerHTML;
 assert.doesNotMatch(html,/cal-grid/);
 for(const label of ['오늘','어제','이번 주','지난주'])assert.match(html,new RegExp(`<p>${label}<span`));
 assert.match(html,/<strong>1회 · 100ml<\/strong>/);
 assert.equal(b.get('#dashboard').hidden,true);assert.match(html,/now-card/);
 b.eval("page='schedule';render()");
 html=b.get('#dashboard').innerHTML;assert.equal(b.get('#dashboard').hidden,false);
 assert.match(html,new RegExp(`data-cal-day="${key}" aria-label="${key} 수유 1회 일정 2건 구매 1건 구글 2건"`));
 assert.match(html,/🍼1 100<\/span><span class="mark plan">📅2<\/span><span class="mark shop">🛒1<\/span><span class="mark gcal">📆2/);
 assert.doesNotMatch(html,/오늘의 수유<\/h2>/);
 const click=dataset=>b.events.get('click')({target:{closest:()=>({dataset})}});
 await click({calDay:key});
 html=b.get('#dashboard').innerHTML;
 assert.match(html,/📆 Google 캘린더 2건<\/h4><p>18:30 · 아빠 회식 <a href="https:\/\/www.google.com\/calendar\/event\?eid=x"/);
 assert.match(html,/종일 · &lt;b&gt;휴가&lt;\/b&gt;<\/p>/);
 assert.match(html,/📅 일정 2건<\/h4><p>08:00 · 소아과/);
 assert.match(html,/19:00 · <span class="who who-엄마">엄마<\/span> 저녁 약속/);
 assert.match(html,/🍼 수유 1회 · 100ml<\/h4>/);assert.match(html,/🛒 구매 예정 1건<\/h4><p>기저귀 · 1팩/);
 assert.doesNotMatch(html,/물티슈 · 2개 <button/);
 await click({addOn:'schedule'});
 assert.match(b.get('#fields').innerHTML,new RegExp(`name="date" type="datetime-local" value="${key}T09:00"`));
 assert.match(b.get('#fields').innerHTML,/<select name="who" required><option >가족/);
 b.get('#dialog').open=false;
 await click({addOn:'shopping'});
 assert.match(b.get('#fields').innerHTML,new RegExp(`name="date" type="date" value="${key}"`));
 b.get('#dialog').open=false;
 const next=new Date(today.getFullYear(),today.getMonth()+1,1),nextKey=`${next.getFullYear()}-${pad(next.getMonth()+1)}`;
 await click({calMonth:nextKey});
 html=b.get('#dashboard').innerHTML;
 assert.match(html,new RegExp(`${next.getFullYear()}년 ${next.getMonth()+1}월`));assert.match(html,/이번 달로/);assert.doesNotMatch(html,/cal-detail/);
 // The stats page keeps the summary cards and tables, without the calendar.
 b.eval("page='stats';render()");
 assert.match(b.get('#content').innerHTML,/summary-cards/);assert.equal(b.get('#dashboard').hidden,true);assert.doesNotMatch(b.get('#dashboard').innerHTML,/cal-grid/);
 // A new shopping item starts without a date; schedule items keep their who.
 b.eval("openForm('shopping')");
 assert.match(b.get('#fields').innerHTML,/name="date" type="date" value=""/);
 b.get('#dialog').open=false;
 b.eval("showLogin('로그아웃')");
 assert.equal(b.get('#dashboard').hidden,true);assert.equal(b.get('#dashboard').innerHTML,'');
 assert.deepEqual(JSON.parse(b.eval('JSON.stringify([shared.calendarEvents,shared.aliases])')),[[],{}]);
});

test('calendar writeback button appears only when the server says the title would change, and asks first',async()=>{
 const server=family(),b=browser({server});
 // Today, so the records page (recent days only) always shows them.
 const day=b.eval('Somhouse.localDateTime().slice(0,10)');
 server.data.records.push({id:'cal-1',type:'feeding',date:day+'T00:01',category:'분유',amount:'10ml',memo:''},
                          {id:'web-1',type:'feeding',date:day+'T00:02',category:'분유',amount:'20ml',memo:''});
 server.googleStatus={auth_state:'ready',review:0,errors:[],services:{},calendar_write:false};
 await b.login();b.eval("page='records';render()");
 assert.doesNotMatch(b.get('#content').innerHTML,/data-writeback/);
 server.googleStatus={...server.googleStatus,calendar_write:true,writeback_ready:[],writeback_pending:[]};
 await b.eval('refreshShared(true)');b.eval("page='records';render()");
 assert.doesNotMatch(b.get('#content').innerHTML,/data-writeback/);  // Calendar already says the same
 server.googleStatus={...server.googleStatus,writeback_ready:['cal-1']};
 await b.eval('refreshShared(true)');b.eval("page='records';render()");
 const html=b.get('#content').innerHTML;
 assert.match(html,/data-writeback="cal-1">캘린더에도 반영/);assert.doesNotMatch(html,/data-writeback="web-1"/);
 server.googleStatus={...server.googleStatus,writeback_ready:[],writeback_pending:['cal-1']};
 await b.eval('refreshShared(true)');b.eval("page='records';render()");
 assert.doesNotMatch(b.get('#content').innerHTML,/data-writeback/);assert.match(b.get('#content').innerHTML,/📆 캘린더 반영 중/);
 server.googleStatus={...server.googleStatus,writeback_ready:['cal-1'],writeback_pending:[]};
 await b.eval('refreshShared(true)');b.eval("page='records';render()");
 const asked=[];b.context.confirm=text=>{asked.push(text);return false;};
 await b.events.get('click')({target:{closest:()=>({dataset:{writeback:'cal-1'}})}});
 assert.match(asked[0],/‘분유 10ml’로 바꿀까요/);
 assert.equal(b.calls.filter(x=>x.url.endsWith('/api/calendar-writeback')).length,0);
});

test('Google links keep the connected account and reject other addresses',async()=>{
 const server=family();
 server.sources={tasks:'https://tasks.google.com/?authuser=ssoomm.project@gmail.com',
  sheet:'https://docs.google.com/spreadsheets/d/abc/edit?authuser=ssoomm.project@gmail.com',
  calendar:'https://calendar.google.com/calendar/r?authuser=ssoomm.project@gmail.com'};
 const b=browser({server});await b.login();
 const html=b.get('#raw-sources').innerHTML;
 assert.match(html,/href="https:\/\/calendar\.google\.com\/calendar\/r\?authuser=ssoomm\.project@gmail\.com"[^>]*>Google 캘린더/);
 assert.match(html,/tasks\.google\.com\/\?authuser=ssoomm/);assert.match(html,/edit\?authuser=ssoomm/);
 server.sources={calendar:'https://calendar.google.com/calendar/r?authuser=x@y.com&next=https://evil.example',tasks:'https://evil.example/',sheet:'https://docs.google.com/spreadsheets/d/abc/edit?x=1'};
 await b.eval('refreshShared(true)');
 assert.equal(b.get('#raw-sources').innerHTML,'');
 server.calendarEvents=[{id:'g',date:'2026-11-17T21:30',end:'2026-11-17T22:30',allDay:false,title:'엄마약속',link:'javascript:alert(1)'}];
 await b.eval('refreshShared(true)');b.eval("page='schedule';calendarDay='2026-11-17';calendarMonth='2026-11';render()");
 assert.match(b.get('#dashboard').innerHTML,/21:30 · 엄마약속<\/p>/);
 b.eval("page='home';render()");
 assert.match(b.get('#content').innerHTML,/<button class="secondary" data-add="feeding">수유 기록<\/button>/);
});

test('home puts recent feedings under their own heading and the voice help after the summaries',async()=>{
 const server=family();server.sources={calendar:'https://calendar.google.com/calendar/r'};
 server.data.records.push({id:'a',type:'feeding',date:'2026-01-01T09:00',category:'분유',amount:'100ml',memo:''});
 const b=browser({server});await b.login();b.eval("page='home';render()");
 const html=b.get('#content').innerHTML;
 assert.match(html,/<section class="repeat" aria-labelledby="repeat-title"><h2 id="repeat-title">최근 수유 다시 기록 <span class="caption">누르면 지금 시각으로 바로 저장돼요<\/span><\/h2><div class="quick"><button class="secondary" data-repeat-category="분유"/);
 assert.doesNotMatch(html,/voice-help/);
 assert.ok(html.indexOf('now-card')<html.indexOf('repeat-title'));
 assert.ok(html.indexOf('repeat-title')<html.indexOf('다가오는 일정'));
 assert.ok(html.indexOf('다가오는 일정')<html.indexOf('summary-cards'));
 b.eval("page='records';render()");
 assert.match(b.get('#content').innerHTML,/<summary>ⓘ 음성·캘린더 입력 도움말 <span class="caption">기억한 말 관리<\/span><\/summary>/);
});

test('calendar marks Korean holidays and substitutes, and upcoming mixes Somhouse and Google events',async()=>{
 const server=family();const today=new Date();const pad=n=>String(n).padStart(2,'0');
 const ym=`${today.getFullYear()}-${pad(today.getMonth()+1)}`,day=n=>`${ym}-${pad(n)}`;
 const future=new Date(today.getTime()+3*86400000),fkey=`${future.getFullYear()}-${pad(future.getMonth()+1)}-${pad(future.getDate())}`;
 server.holidays=[{date:day(3),name:'개천절',substitute:false},{date:day(5),name:'개천절',substitute:true}];
 server.calendarEvents=[{id:'g',date:fkey+'T19:00',end:fkey+'T21:00',allDay:false,title:'아빠 저녁',link:'https://www.google.com/calendar/event?eid=a'},
                        {id:'old',date:'2000-01-01T09:00',end:'2000-01-01T10:00',allDay:false,title:'지난 일정',link:''}];
 server.data.schedule.push({id:'s',date:fkey+'T08:00',title:'소아과',who:'엄마',memo:''});
 const b=browser({server});await b.login();b.eval("page='schedule';render()");
 const board=b.get('#dashboard').innerHTML;
 assert.match(board,new RegExp(`class="cal-day red[^"]*" data-cal-day="${day(3)}" aria-label="[^"]* 개천절"><span class="num">3</span><span class="holiday">개천절</span>`));
 assert.match(board,new RegExp(`data-cal-day="${day(5)}"[^>]*><span class="num">5</span><span class="holiday">대체공휴일\\(개천절\\)</span>`));
 const sunday=[...Array(28).keys()].map(i=>i+1).find(n=>new Date(today.getFullYear(),today.getMonth(),n).getDay()===0);
 assert.match(board,new RegExp(`class="cal-day red[^"]*" data-cal-day="${day(sunday)}"`));
 await b.events.get('click')({target:{closest:()=>({dataset:{calDay:day(5)}})}});
 assert.match(b.get('#dashboard').innerHTML,new RegExp(`<h3>${day(5)} · <span class="holiday-name">대체공휴일\\(개천절\\)</span></h3>`));
 b.eval("page='home';render()");
 const html=b.get('#content').innerHTML;
 const upcoming=html.slice(html.indexOf('다가오는 일정'),html.indexOf('구매 예정</h2>'));
 assert.ok(upcoming.indexOf('소아과')<upcoming.indexOf('아빠 저녁'));
 assert.match(upcoming,/<strong>아빠 저녁<\/strong> <span class="badge gcal">📆 Google<\/span>/);
 assert.match(upcoming,/Google에서 열기/);assert.doesNotMatch(upcoming,/지난 일정/);
});

test('sleep records are entered, confirmed, totalled and shown on the calendar',async()=>{
 const server=family();const today=new Date();const pad=n=>String(n).padStart(2,'0');
 const key=`${today.getFullYear()}-${pad(today.getMonth()+1)}-${pad(today.getDate())}`;
 server.data.records.push({id:'n',type:'sleep',date:key+'T00:10',end:key+'T01:40',category:'밤잠',memo:''},
  {id:'g',type:'sleep',date:key+'T00:30',end:'',category:'밤잠',memo:'',confirm:'category'});
 const b=browser({server});await b.login();b.eval("page='home';render()");
 let html=b.get('#content').innerHTML;
 assert.match(html,/data-add="sleep">수면<\/button>/);
 assert.match(html,/😴 [0-9-]+ 00:30 · 깬 시각 미입력<\/strong> · 시각으로 추정: 밤잠/);
 assert.match(html,/data-confirm-id="g" data-confirm-category="낮잠">낮잠/);
 assert.match(html,/<span class="sleep-line">😴 2회 · 1시간 30분<\/span>/);
 b.eval("page='schedule';render()");
 assert.match(b.get('#dashboard').innerHTML,/<span class="mark sleep">😴1h 30m<\/span>/);
 const click=dataset=>b.events.get('click')({target:{closest:()=>({dataset})}});
 await click({confirmId:'g',confirmCategory:'낮잠'});
 assert.deepEqual(server.confirms.at(-1),{id:'g',category:'낮잠'});
 await click({calDay:key});
 assert.match(b.get('#dashboard').innerHTML,/😴 수면 2회<\/h4><p>밤잠 · 00:10~01:40 \(1시간 30분\)/);
 await click({add:'sleep'});
 assert.match(b.get('#formtitle').textContent,/수면 기록/);
 assert.match(b.get('#fields').innerHTML,/<select name="category" required><option >낮잠<\/option><option >밤잠/);
 b.get('#form').values={date:key+'T13:00',end:key+'T13:45',category:'낮잠',memo:''};
 await b.get('#form').onsubmit({preventDefault(){},target:b.get('#form')});
 const saved=server.data.records.find(x=>x.date===key+'T13:00');
 assert.deepEqual([saved.type,saved.category,saved.end],['sleep','낮잠',key+'T13:45']);
 b.eval("page='records';render()");
 assert.match(b.get('#content').innerHTML,/수면 · 낮잠 · 13:00~13:45 \(45분\)/);
 assert.match(b.get('#content').innerHTML,/<option value="sleep" >수면<\/option>/);
});

test('a record of a newer type is let through to be left out, a broken record of a known type still blocks the payload',async()=>{
 const server=family();
 server.data.records.push({id:'s',type:'sleep',date:'2026-11-17T13:00',end:'',category:'낮잠',memo:''},
  {id:'f',type:'feeding',date:'2026-11-17T09:00',category:'분유',amount:'100ml',memo:''},
  {id:'h',type:'hospital',date:'2026-11-17T10:00',hospital:'솜소아과',reason:'접종',memo:''});
 const b=browser({server});await b.login();
 assert.equal(b.eval('sharedReady'),true);assert.equal(b.eval('data.records.length'),3);
 assert.equal(b.eval("valid({records:[{id:'x',type:'nap',date:'d'}],schedule:[],shopping:[]})"),true);
 assert.equal(b.eval("known({records:[{id:'x',type:'nap',date:'d'}],schedule:[],shopping:[]}).records.length"),0);
 for(const bad of ["{id:'x',type:'nap'}","{id:'x',date:'d'}","null","{id:'x',type:'__proto__',date:1}"])assert.equal(b.eval(`valid({records:[${bad}],schedule:[],shopping:[]})`),false,bad);
 assert.equal(b.eval("valid({records:[{id:'x',type:'sleep',date:'d'}],schedule:[],shopping:[]})"),false);
});

test('home leads with the last feeding and sleep; schedules list the soonest first and fold the past',async()=>{
 const server=family(),pad=n=>String(n).padStart(2,'0'),stamp=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
 const at=minutes=>stamp(new Date(Date.now()+minutes*60000));
 server.data.records.push({id:'f1',type:'feeding',date:at(-200),category:'분유',amount:'100ml'},{id:'f2',type:'feeding',date:at(-65),category:'모유',amount:'15분'},
  {id:'z',type:'sleep',date:at(-30),category:'낮잠',end:''});
 server.data.schedule.push({id:'far',date:at(60*24*20),title:'먼 일정'},{id:'soon',date:at(60*24),title:'가까운 일정'},{id:'old',date:at(-60*24*3),title:'지난 일정'});
 const b=browser({server});await b.login();b.eval("page='home';render()");
 let html=b.get('#content').innerHTML;
 assert.match(html,/마지막 수유<\/p><strong>1시간 5분 전<\/strong><span>[^<]* · 모유 15분/);
 assert.match(html,/마지막 수면<\/p><strong>자는 중 · 30분째<\/strong>/);
 assert.ok(html.indexOf('now-card')<html.indexOf('class="quick"'));
 b.eval("page='schedule';render()");
 html=b.get('#content').innerHTML;
 assert.ok(html.indexOf('가까운 일정')<html.indexOf('먼 일정'));
 assert.match(html,/다가오는 2 · 지난 1/);
 assert.match(html,/<details class="past"><summary>지난 일정 1개<\/summary>[^]*지난 일정<\/strong>/);
 server.data.records.find(x=>x.id==='z').end=at(-5);await b.eval('refreshShared(true)');b.eval("page='home';render()");
 assert.match(b.get('#content').innerHTML,/마지막 수면<\/p><strong>깬 지 5분<\/strong><span>낮잠 25분 · /);
});

test('sleep start and end buttons, and a feeding ends the open sleep',async()=>{
 const server=family(),b=browser({server});await b.login();b.eval("page='home';render()");
 const click=dataset=>b.events.get('click')({target:{closest:()=>({dataset})}});
 assert.match(b.get('#content').innerHTML,/data-sleep-start="1">😴 수면 시작/);
 await click({sleepStart:'1'});
 const sleep=server.data.records.find(x=>x.type==='sleep');
 assert.equal(sleep.end,'');assert.ok(['낮잠','밤잠'].includes(sleep.category));
 assert.match(b.get('#content').innerHTML,new RegExp(`data-sleep-end="${sleep.id}">☀️ 수면 종료`));
 assert.match(b.get('#content').innerHTML,/자는 중 · 방금/);
 // Pressed in the same minute: nothing is saved.
 await click({sleepEnd:sleep.id});assert.match(b.alerts.at(-1),/1분/);assert.equal(sleep.end,'');
 // Started 45 minutes ago, then ended with the button.
 const pad=n=>String(n).padStart(2,'0'),stamp=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
 sleep.date=stamp(new Date(Date.now()-45*60000));await b.eval('refreshShared(true)');
 await click({sleepEnd:sleep.id});
 assert.equal(server.data.records.find(x=>x.id===sleep.id).end,b.eval('Somhouse.localDateTime()'));
 assert.match(b.get('#connection-status').textContent,/45분을 기록했어요/);
 // A new open sleep is ended by recording a feeding.
 server.data.records.push({id:'s2',type:'sleep',date:stamp(new Date(Date.now()-90*60000)),end:'',category:'낮잠'});
 await b.eval('refreshShared(true)');
 b.eval("openForm('feeding')");b.get('#form').values={date:b.eval('Somhouse.localDateTime()'),category:'분유',amount:'120ml',memo:''};
 await b.eval("document.querySelector('#form').onsubmit({preventDefault(){},target:document.querySelector('#form')})");
 assert.equal(server.data.records.find(x=>x.id==='s2').end,b.eval('Somhouse.localDateTime()'));
 assert.match(b.get('#connection-status').textContent,/수유를 기록해서 낮잠을 .*에 끝냈어요 \(1시간 30분\)/);
});

test('records are grouped by day, cards open the editor, and delete lives in the dialog',async()=>{
 const server=family(),pad=n=>String(n).padStart(2,'0'),day=n=>{const d=new Date(Date.now()-n*86400000);return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;};
 for(const n of [0,1,5])server.data.records.push({id:'f'+n,type:'feeding',date:day(n)+'T00:05',category:'분유',amount:'100ml',memo:''});
 server.data.shopping.push({id:'p1',title:'손수건',quantity:'5장',done:'no'},{id:'p2',title:'분유',quantity:'1통',date:day(-3),done:'no'},{id:'p3',title:'물티슈',quantity:'1',date:day(-1),done:'yes'});
 const b=browser({server});await b.login();b.eval("page='records';render()");
 let html=b.get('#content').innerHTML;
 assert.match(html,/<h3 class="day-head">[^<]+<span>🍼 1회 · 100ml<\/span><\/h3>/);
 assert.match(html,/data-add="sleep">수면 추가/);
 assert.doesNotMatch(html,/data-id="f5"/);assert.match(html,/data-more-days="7">이전 기록 더 보기 \(1일 남음\)/);
 assert.doesNotMatch(html,/data-action="delete"/);
 const click=dataset=>b.events.get('click')({target:{closest:sel=>sel==='a'?null:({dataset})}});
 await click({moreDays:'7'});assert.match(b.get('#content').innerHTML,/data-id="f5"/);
 await click({action:'edit',key:'records',id:'f0'});
 assert.equal(b.get('#dialog').open,true);assert.equal(b.get('#delete-item').hidden,false);
 await b.get('#delete-item').onclick();
 assert.ok(!server.data.records.some(x=>x.id==='f0'));
 b.eval("openForm('shopping')");assert.match(b.get('#fields').innerHTML,/name="quantity" type="text" value="1"/);assert.equal(b.get('#delete-item').hidden,true);
 b.get('#dialog').open=false;
 b.eval("page='shopping';render()");html=b.get('#content').innerHTML;
 assert.ok(html.indexOf('분유')<html.indexOf('손수건'));
 assert.match(html,/살 것 2 · 산 것 1/);assert.match(html,/<details class="past"><summary>산 것 1개<\/summary>[^]*다시 사기/);
 assert.match(html,/✓ 샀어요/);
});

test('who list shows registered children, and a child can be added from the schedule form',async()=>{
 const server=family();server.data.schedule.push({id:'s1',date:'2099-01-01T10:00',title:'검진',who:'아기'});
 const b=browser({server});await b.login();
 b.eval("openForm('schedule')");
 let html=b.get('#fields').innerHTML;
 assert.match(html,/<option >가족<\/option><option >엄마<\/option><option >아빠<\/option><option >아기<\/option><option value="__add_child__">＋ 아기 추가…/);
 b.get('#dialog').open=false;
 const prompts=['솜이'];b.context.prompt=()=>prompts.shift();b.context.confirm=()=>true;
 assert.equal(await b.eval('addChild()'),'솜이');
 assert.deepEqual(server.settingsCalls.at(-1),{children:['솜이'],rename:{'아기':'솜이'}});
 b.eval("openForm('schedule')");html=b.get('#fields').innerHTML;
 assert.match(html,/<option >아빠<\/option><option >솜이<\/option><option value="__add_child__">/);assert.doesNotMatch(html,/>아기</);
 b.get('#dialog').open=false;
 b.eval("page='schedule';render()");html=b.get('#content').innerHTML;
 assert.match(html,/👶 아기: 솜이 <button class="plain small" data-manage-children="1">아기 이름 관리/);
 assert.match(html,/<span class="who who-아기">솜이<\/span> 검진/);
 // Rename one and add another in one line; the renamed child's schedules follow.
 b.context.prompt=()=>'솜솜이, 하늘';
 await b.eval('manageChildren()');
 assert.deepEqual(server.settingsCalls.at(-1),{children:['솜솜이','하늘']});
});
