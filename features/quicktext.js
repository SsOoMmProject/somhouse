'use strict';
/* One line becomes records with no AI, no API key and no network: "새벽 3시 분유 120 먹고 4시에 잠".
   The rules run on this device and only ever propose; nothing is saved until a person presses save.
   Two promises: a value that is not certain is marked to be checked instead of being guessed, and words that were not
   read are shown (or kept in the memo) instead of being dropped. Things to buy, plans and messages for the next
   caregiver are recognized and handed to their own screens. The microphone listens only while tapped. */
(function (root) {
  const INPUT_MAX = 200, FUTURE_MINUTES = 10, OPEN_SLEEP_MINUTES = 16 * 60, FAR_MINUTES = 8 * 60;
  const pad = n => String(n).padStart(2, '0');
  const stampOf = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const dateOf = stamp => new Date(stamp + ':00');
  const plus = (stamp, minutes) => stampOf(new Date(dateOf(stamp).getTime() + minutes * 60000));
  const minutesBetween = (a, b) => Math.round((dateOf(b) - dateOf(a)) / 60000);
  const NUMBERS = {한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 열한: 11, 열두: 12};
  // "세시 반" as a speech recognizer writes it becomes "3시 30분", "한 시간 반" becomes "1시간 30분".
  function normalize(text) {
    return String(text || '').slice(0, INPUT_MAX).replace(/\s+/g, ' ').trim()
      .replace(/(^|[\s,.])(열두|열한|열|한|두|세|네|다섯|여섯|일곱|여덟|아홉)\s*시간/g, (_, before, word) => `${before}${NUMBERS[word]}시간`)
      .replace(/(열두|열한|열|한|두|세|네|다섯|여섯|일곱|여덟|아홉)\s*시(?=[^간]|$)/g, (_, word) => `${NUMBERS[word]}시`)
      .replace(/(\d)\s*시간\s*반/g, '$1시간 30분')
      .replace(/(\d)\s*시\s*반/g, '$1시 30분')
      .replace(/밀리리터|밀리|미리|씨씨|시시/g, 'ml').replace(/(\d\s*)cc\b/gi, '$1ml');
  }
  // Clauses end at punctuation, after a verb that continues ("먹고", "자고"...), and after a finished verb, because
  // speech arrives with no punctuation at all ("분유 120 먹었어 기저귀 갈았어").
  const GOING_ON = /(먹고|먹었고|먹이고|먹였고|마시고|했고|하고|쌌고|싸고|갈고|갈았고|자고|잤고|자서|잠들고|잠들었고|잠들어서|깨고|깼고|재우고|재웠고|남기고|남겼고)(?=\s)/g;
  const FINISHED = /((?:먹었|먹였|마셨|갈았|쌌|잤|깼|물렸|재웠|잠들었|했|떨어졌|없|남겼|토했)(?:어요|어|습니다|음|대)|먹음|먹임|갈음|깸)(?=\s)/g;
  function clauses(text) {
    return text.replace(GOING_ON, '$1\n').replace(FINISHED, '$1\n')
      .split(/[\n,，.。;!?]|그리고|그 다음에?|다음에/).map(x => x.trim()).filter(Boolean);
  }

  const RELATIVE = /(\d+)\s*시간(?:\s*(\d+)\s*분)?\s*전|(\d+)\s*분\s*전/;
  const CLOCK = /(?:(새벽|아침|오전|낮|점심|오후|저녁|밤)\s*)?(\d{1,2})\s*시(?!간)(?:\s*(\d{1,2})\s*분(?!\s*전))?|(?:(새벽|아침|오전|낮|점심|오후|저녁|밤)\s*)?\b(\d{1,2}):(\d{2})\b/;
  const AM = ['새벽', '아침', '오전'], PM = ['낮', '점심', '오후', '저녁', '밤'];
  // Words that place something in the day without saying when.
  const VAGUE = /새벽|아침|점심|오전|오후|저녁|낮에|밤(?!잠)|아까|중간에|(?:좀|조금|얼마)\s*전/;
  // Candidate hours in 24h for a spoken hour and part of the day.
  function hours(hour, part) {
    if (hour > 24 || hour < 0) return [];
    if (hour > 12) return [hour % 24];
    if (AM.includes(part)) return [hour % 12];
    if (part === '밤') return hour === 12 ? [0] : hour >= 6 ? [hour + 12] : [hour];  // "밤 2시" is after midnight.
    if (PM.includes(part)) return [hour === 12 ? 12 : hour + 12];
    return hour === 12 ? [0, 12] : hour === 0 ? [0] : [hour, hour + 12];
  }
  const clocksIn = text => [...text.matchAll(new RegExp(CLOCK.source, 'g'))]
    .map(m => ({index: m.index, text: m[0], part: m[1] || m[4] || '', hour: Number(m[2] ?? m[5]), minute: Number(m[3] ?? m[6] ?? 0)}))
    .filter(x => x.minute < 60 && x.hour <= 24);
  const onDay = (now, back, hour, minute) => { const d = dateOf(now); return stampOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, hour, minute)); };
  // Every time a spoken clock time can mean, oldest first: up to now, or that very day when a day was said.
  function meanings(clock, now, day) {
    const list = hours(clock.hour, clock.part), limit = plus(now, FUTURE_MINUTES);
    if (day !== null) {
      const all = list.map(h => onDay(now, day, h, clock.minute)).sort(), past = all.filter(x => x <= limit);
      return past.length ? past : all.slice(0, 1);  // "오늘 오후 5시" before 5: kept, and flagged as later than now.
    }
    return [2, 1, 0].flatMap(back => list.map(h => onDay(now, back, h, clock.minute))).filter(x => x <= limit).sort();
  }
  const DATE = /(\d{1,2})월\s*(\d{1,2})일/;
  // "낮잠 전에", "수유 후": beside something else, which says no clock time.
  const BESIDE = /(?:낮잠|밤잠|잠|자기|수유|먹기|목욕|외출)\s*(?:바로\s*)?(?:직전|직후|전|후)(?:에|쯤)?(?=\s|$)/;
  // Whole days from a spoken date back to today; negative when it is still ahead this year.
  function daysBack(date, now) {
    const today = dateOf(now), that = new Date(today.getFullYear(), date[1] - 1, Number(date[2])), base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    let days = Math.round((base - that) / 86400000);
    if (days > 300) days = Math.round((base - new Date(today.getFullYear() + 1, date[1] - 1, Number(date[2]))) / 86400000);  // In December, "1월 3일" is next year.
    if (days < -300) days = Math.round((base - new Date(today.getFullYear() - 1, date[1] - 1, Number(date[2]))) / 86400000);  // In January, "12월 30일" is last year.
    return days;
  }
  // Takes the time expressions out of a clause.
  function timesOf(clause, now) {
    let rest = clause.replace(BESIDE, ' '), day = null;
    const date = rest.match(DATE), ago = rest.match(/(\d{1,2})\s*일\s*전|이틀\s*전|사흘\s*전/);
    if (date) { day = daysBack(date, now); rest = rest.replace(date[0], ' '); }
    else if (ago) { day = ago[1] ? Number(ago[1]) : ago[0].startsWith('이틀') ? 2 : 3; rest = rest.replace(ago[0], ' '); }
    else if (/그저께|그제/.test(rest)) { day = 2; rest = rest.replace(/그저께|그제/, ' '); }
    else if (/어제/.test(rest)) { day = 1; rest = rest.replace('어제', ' '); }
    else if (/오늘/.test(rest)) { day = 0; rest = rest.replace('오늘', ' '); }
    const dated = day !== null, relative = rest.match(RELATIVE);
    if (relative) {
      const minutes = relative[3] !== undefined ? Number(relative[3]) : Number(relative[1]) * 60 + Number(relative[2] || 0);
      return {slots: [[plus(now, -minutes)]], rest: rest.replace(relative[0], ' '), had: true, dated: true};
    }
    const clocks = clocksIn(rest);
    if (clocks.length) {
      const after = i => rest.slice(clocks[i].index + clocks[i].text.length, clocks[i + 1]?.index);
      const range = clocks.length === 2 && /^\s*(?:부터|에서|~|-|–)\s*$/.test(after(0)), until = clocks.length === 1 && /^\s*까지/.test(after(0));
      const slots = clocks.map(c => meanings(c, now, day));
      for (const c of clocks) rest = rest.replace(c.text, ' ');
      return slots.every(x => x.length) ? {slots, rest, had: true, dated, range, until} : {slots: [], rest, had: true, bad: true, dated};
    }
    if (/방금|지금|막\s/.test(rest)) return {slots: [[now]], rest: rest.replace(/방금|지금/, ' '), had: true, dated: true};
    return day ? {slots: [], rest, had: true, bad: true, dated} : {slots: [], rest, had: false, dated};
  }
  // Times in the order they were told. A story moves forward, stays close together and ends by now; when that does not
  // fit, each time is taken as its latest past meaning and marked as not sure.
  function settle(slots) {
    let best = null;
    for (const first of slots[0] || []) {
      const chain = [first];
      for (const list of slots.slice(1)) {
        const next = list.find(x => x >= chain[chain.length - 1]);
        if (!next) break;
        chain.push(next);
      }
      if (chain.length < slots.length) continue;
      const span = minutesBetween(first, chain[chain.length - 1]);
      if (!best || span < best.span || (span === best.span && first > best.chain[0])) best = {chain, span};
    }
    const latest = slots.map(x => x[x.length - 1]);
    if (!best) return {chain: latest, sure: false};
    const far = best.chain.some((x, i) => i > 0 && minutesBetween(best.chain[i - 1], x) > FAR_MINUTES);
    return far && latest.join() !== best.chain.join() ? {chain: latest, sure: false} : {chain: best.chain, sure: true};
  }

  // What a clause is about when it is not a record of the past.
  const GOODS = /기저귀|분유|물티슈|젖병|젖꼭지|세제|휴지|이유식|간식|로션|크림|면봉|유산균|손수건|세정제|비타민/g;
  const BUY = /사야|사\s*와|사다\s*(?:줘|주)|살\s*것|살것|주문/;
  const LOW = /(?:기저귀|분유|물티슈|젖병|젖꼭지|세제|휴지|이유식|간식|로션|크림|면봉|유산균|손수건|세정제|비타민)[이가도은는]?\s*(?:거의|이제|벌써|곧|얼마|다|\s)*(?:떨어|썼|모자라|부족|안\s*남|없)/;
  const TELL = /(?:전해|알려|말해|전달해)\s*(?:줘|주세요|줄래|주라)|전달\s*부탁/;
  const WILL = /[일할갈올을릴울길]\s*(?:거야|거예요|거임|것|예정|계획)|예정|려고|(?<!쉬)야\s*(?:해|돼|함|된다|겠)/;
  const AHEAD = /내일|모레|글피|다음\s*주|이번\s*주\s*[월화수목금토일]요일|(?<!지난\s?주\s?|지난\s?)[월화수목금토일]요일|예약|이따/;
  function intentOf(clause, now) {
    if (TELL.test(clause)) return 'handoff';
    if (BUY.test(clause) || LOW.test(clause)) return 'shopping';
    const date = clause.match(DATE);
    return AHEAD.test(clause) || WILL.test(clause) || (date && daysBack(date, now) < 0) ? 'schedule' : '';
  }
  const goodsOf = clause => [...new Set(clause.match(GOODS) || [])].join(', ')
    || clause.replace(BUY, ' ').replace(/(?:\s|^)(?:좀|더|빨리|꼭|해|돼|됨|된다|할|것)(?=\s|$)/g, ' ').replace(/[을를도은는이가]?\s*$/, '').replace(/\s+/g, ' ').trim();
  const messageOf = clause => clause.replace(/^(?:다음\s*사람|[가-힣]{1,5})(?:한테|에게|께)\s*/, '').replace(/(?:고\s*)?(?:(?:전해|알려|말해|전달해)\s*(?:줘|주세요|줄래|주라)|전달\s*부탁\S*)\s*$/, '').trim();
  // "내일 10시 30분 소아과 예방접종" → when and what. With no part of the day, 1~6 is the afternoon.
  function planOf(clause, now) {
    const today = dateOf(now), at = (y, m, d, h, min) => stampOf(new Date(y, m, d, h, min)), WEEK = '월화수목금토일';
    let rest = clause;
    const near = rest.match(/내일|모레|글피/), week = rest.match(/(다음\s*주|이번\s*주)?\s*([월화수목금토일])요일/), date = rest.match(/(\d{1,2})월\s*(\d{1,2})일/);
    let day = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (date) { day = new Date(today.getFullYear(), date[1] - 1, Number(date[2])); if (stampOf(day).slice(0, 10) < now.slice(0, 10)) day.setFullYear(day.getFullYear() + 1); rest = rest.replace(date[0], ' '); }
    else if (near) { day.setDate(day.getDate() + {내일: 1, 모레: 2, 글피: 3}[near[0]]); rest = rest.replace(near[0], ' '); }
    else if (week) {
      const monday = (today.getDay() + 6) % 7, want = WEEK.indexOf(week[2]);
      day.setDate(day.getDate() + (week[1]?.startsWith('다음') ? 7 - monday + want : week[1] ? want - monday : (want - monday + 7) % 7 || 7));
      rest = rest.replace(week[0], ' ');
    }
    const clock = clocksIn(rest)[0];
    let hour = 9, minute = 0;
    if (clock) { hour = clock.part || clock.hour > 12 ? hours(clock.hour, clock.part)[0] : clock.hour <= 6 ? clock.hour + 12 : clock.hour; minute = clock.minute; rest = rest.replace(clock.text, ' '); }
    const title = rest.replace(/다음\s*주|이번\s*주|이따가?|예약(?:했어|했음|함)?/g, ' ').replace(/(?:^|\s)(?:에|로|까지|부터|있어|있음|가야\s*(?:해|돼|함)?|가기)(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
    return {date: at(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute), title: title || '일정', timed: Boolean(clock)};
  }

  const duration = text => {
    const m = text.match(/(\d+)\s*시간(?:\s*(\d+)\s*분)?(?!\s*전)/), n = text.match(/(\d+)\s*분(?!\s*전)/);
    return m ? Number(m[1]) * 60 + Number(m[2] || 0) : n ? Number(n[1]) : null;
  };
  // What the family usually writes for an amount with no stated kind.
  function usualKind(records, unit) {
    const fits = x => x.type === 'feeding' && (unit === 'ml' ? /ml$/i.test(x.amount || '') : /분$/.test(x.amount || ''));
    return [...records].filter(fits).sort((a, b) => String(b.date).localeCompare(String(a.date)))[0]?.category || (unit === 'ml' ? '분유' : '모유');
  }
  const MILK = /분유|모유|직수|젖(?!병|꼭지)|혼합|수유|맘마/, EATS = /먹|마셨|마심|물렸|물림/;
  const OTHER_FOOD = /이유식|밥|죽|간식|과일|과자|요거트|치즈|약|시럽|유산균|비타민|영양제|물(?![렸림리티])/;
  // Anything but the whole amount that was named.
  const PARTLY = /남기|남김|남긴|남겼|남았|조금|거의|먹다|마저|반만|반\s*정도|절반/;
  const NUMBER = /(?<![\d.:])(\d{2,3})(?![\d.:]|\s*(?:번|개|일|월|시|분|도|살|주|초|장|팩|병|%|kg|cm))/g;
  function feedingFrom(rest, records, lasted) {
    const word = rest.match(MILK)?.[0], sides = [...rest.matchAll(/(왼쪽|오른쪽|왼|오른)\s*(\d{1,2})\s*분/g)];
    const inMl = [...rest.matchAll(/(\d+(?:\.\d+)?)\s*ml/gi)].map(m => Number(m[1])), plain = [...rest.replace(/\d+(?:\.\d+)?\s*ml/gi, ' ').matchAll(NUMBER)].map(m => Number(m[1]));
    if (!word && (OTHER_FOOD.test(rest) || (!sides.length && !(EATS.test(rest) && (inMl.length || plain.length))))) return null;
    const both = /분유/.test(rest) && /모유/.test(rest);
    let category = both ? '혼합' : sides.length || word === '직수' || word === '젖' ? '모유' : ['분유', '모유', '혼합'].includes(word) ? word : '';
    const notes = [], problems = [], minutes = rest.match(/(\d+)\s*분(?!\s*전)/), amounts = category === '모유' ? inMl : [...inMl, ...plain];
    let amount = '', memo = '';
    if (sides.length) {
      amount = `${sides.reduce((sum, m) => sum + Number(m[2]), 0)}분`;
      memo = sides.map(m => `${m[1].startsWith('왼') ? '왼쪽' : '오른쪽'} ${m[2]}분`).join(' · ');
    } else if (amounts.length) {
      const left = rest.match(/(\d{1,3})\s*(?:ml)?\s*(?:정도|쯤)?\s*(?:을|를)?\s*남[겼김기았]/), half = /반만|반\s*정도|절반/.test(rest);
      let value = amounts[0];
      if (half && amounts.length === 1) { notes.push(`${value}ml의 반으로 계산했어요`); value = Math.round(value / 2); }
      else if (left && amounts.length === 2 && Number(left[1]) < value) { notes.push(`${value}ml에서 남긴 ${left[1]}ml를 뺐어요`); value -= Number(left[1]); }
      else if (PARTLY.test(rest)) problems.push('먹은 양을 확인해 주세요');
      else if (amounts.length > 1) problems.push('숫자가 여러 개예요. 양을 확인해 주세요');
      if (value > 400) problems.push('양이 맞는지 확인해 주세요');
      amount = `${value}ml`;
    } else if (minutes || (lasted && category === '모유')) {
      const value = minutes ? Number(minutes[1]) : lasted;
      amount = `${value}분`;
      if (category === '분유') { amount = ''; }
      else if (value > 90) problems.push('시간이 맞는지 확인해 주세요');
    } else if (category === '모유' && plain.length) problems.push('분인지 ml인지 적어 주세요');
    if (!category) {
      category = amount ? usualKind(records, amount.endsWith('ml') ? 'ml' : '분') : '분유';
      notes.push(`종류를 말하지 않아 ${category}로 넣었어요`);
    }
    if (!amount && !problems.length) problems.push('양을 입력해 주세요');
    return {fields: {type: 'feeding', category, amount}, notes, problems, memo};
  }
  function diaperFrom(rest) {
    const pee = /소변|오줌|쉬야|쉬(?=\s|$|했|함|하|를|랑|도|만|쌌)/.test(rest), poo = /대변|응가|똥|변을|변\s*봤|응아|끙아|설사/.test(rest);
    if (!pee && !poo && !/기저귀/.test(rest)) return null;
    return {type: 'diaper', category: pee && poo ? '둘 다' : poo ? '대변' : pee ? '소변' : ''};
  }
  const SLEEP = /낮잠|밤잠|수면|잠들|잠듦|잠(?!깐|시|바|옷|자리)|잤|재웠|재움|자기 시작|취침|자는 중|자고|자서|재우/, WAKE = /깼|깸|기상|일어났|일어남|깨어/;
  // Falling asleep can be now; having slept cannot, so it needs its times.
  const FELL = /잠들|잠듦|재웠|재움|재우|시작|취침|자는 중|자고 있|잠\s*$/;
  // "안 먹었어": it did not happen, so there is nothing to record.
  const NOT = /(?:^|\s)(?:안|못)\s*(?:먹|마셨|잤|자|쌌|싸|갈|했|깼|함)|않(?=[았고는])/;
  function latestOpenSleep(records, at) {
    return records.filter(x => x.type === 'sleep' && !x.end && x.date && x.date <= at && (minutesBetween(x.date, at) <= OPEN_SLEEP_MINUTES))
      .sort((a, b) => b.date.localeCompare(a.date))[0] || null;
  }
  const daytime = stamp => Number(stamp.slice(11, 13)) >= 7 && Number(stamp.slice(11, 13)) < 19;
  const sleepKind = (word, at) => word.includes('낮잠') ? '낮잠' : word.includes('밤잠') ? '밤잠' : daytime(at) ? '낮잠' : '밤잠';
  // Words the rules understand, by how they begin; a clause with any other word keeps its own text in the memo.
  const KNOWN = /^(?:분유|모유|직수|젖|혼합|수유|맘마|소변|오줌|쉬|대변|응가|응아|끙아|똥|변|기저귀|낮잠|밤잠|수면|잠|왼|오른|먹|마[셨시심]|갈[았음고]|쌌|싸|했|하|함|잤|자[고서는기]|재[웠우움]|깼|깸|깨|일어|기상|취침|물[렸려림]|탔|타서|줬|줌|주고|완료|기록|시작|방금|지금|막|아까|오늘|어제|그저께|그제|이틀|사흘|새벽|아침|점심|저녁|오전|오후|낮|밤|각각|씩|둘|다|잘|또|총|모두|정도|쯤|경|에|부터|까지|동안|랑|이랑|반만|절반|반|한|두|세|네|번|남[겼김기긴]|마저|조금|거의|전|후|ml|분|시간|\d)/;
  const extraWords = clause => clause.split(' ').some(x => x && !KNOWN.test(x));

  // "10시에 분유 100 9시에 응가" with no pause between: cut before the second kind, taking along the time just before it.
  const EVENT = /(분유|모유|직수|젖(?!병|꼭지)|혼합|수유|맘마)|(소변|오줌|대변|응가|응아|끙아|똥|설사|기저귀|쉬(?=\s|$|했|하|랑|야))|(낮잠|밤잠|잠들|잤|재웠)/g;
  const JUST_BEFORE = new RegExp(`(?:${CLOCK.source}|${RELATIVE.source}|방금|지금)\\s*(?:에|쯤|경)?(?:에)?\\s*$`);
  function apart(clause) {
    const cuts = [];
    let kind = 0, word = '';
    for (const m of clause.replace(BESIDE, x => ' '.repeat(x.length)).matchAll(EVENT)) {
      const now = m[1] ? 1 : m[2] ? 2 : 3;
      const timed = clause.slice(0, m.index).match(JUST_BEFORE)?.index, since = clause.slice(cuts[cuts.length - 1] || 0, timed ?? m.index);
      // Another kind, the same kind with its own time ("1시 응가 2시 쉬"), or another milk after an amount ("모유 10분 분유 40").
      if (kind && (now !== kind || (timed !== undefined && since.trim()) || (now === 1 && m[1] !== word && /\d/.test(since)))) cuts.push(timed ?? m.index);
      kind = now; word = m[1] || '';
    }
    return [0, ...cuts].map((from, i, all) => clause.slice(from, all[i + 1])).map(x => x.trim()).filter(Boolean);
  }

  // {items: records to check and save, rest: words that belong elsewhere or were not read}.
  function read(text, now, records = []) {
    const items = [], rest = [], parts = clauses(normalize(text)).flatMap(x => (intentOf(x, now) || NOT.test(x) ? [x] : apart(x))), told = parts.map(clause => {
      const intent = intentOf(clause, now);
      return {clause, intent, time: intent || NOT.test(clause) ? {slots: [], rest: clause, had: false} : timesOf(clause, now)};
    });
    const {chain, sure} = settle(told.flatMap(x => x.time.slots)), limit = plus(now, FUTURE_MINUTES);
    let used = 0, before = '', waiting = '', vague = false;
    const milky = parts.some(x => MILK.test(x) || EATS.test(x));
    // A clock time with no date can land on an earlier day: say so, so a wrong guess is easy to spot.
    const dayNote = (time, stamp) => time.had && !time.dated && stamp.slice(0, 10) !== now.slice(0, 10) ? [`${Number(stamp.slice(5, 7))}/${Number(stamp.slice(8, 10))} ${stamp.slice(11)}로 넣었어요`] : [];
    const put = (record, problems, notes, clause, memo = '') => {
      const words = [waiting, extraWords(clause) ? clause : ''].filter(Boolean).join(' ');
      items.push({record: {...record, memo: [memo, words].filter(Boolean).join(' · ').slice(0, 200)}, problems: [...new Set(problems)], notes});
      waiting = ''; vague = false;
    };
    const last = () => items[items.length - 1];
    for (const {clause, intent, time} of told) {
      const times = chain.slice(used, used + time.slots.length), own = time.rest;
      used += time.slots.length;
      if (intent) {
        if (intent === 'shopping') { const title = goodsOf(clause); if (title && !rest.some(x => x.kind === 'shopping' && x.title === title)) rest.push({kind: 'shopping', text: clause, title}); }
        else if (intent === 'handoff') rest.push({kind: 'handoff', text: clause, title: messageOf(clause)});
        else rest.push({kind: 'schedule', text: clause, ...planOf(clause, now)});
        continue;
      }
      const problems = [], at = times[0] || before || now;
      if (time.bad || (times.length && !sure) || (!time.had && (vague || VAGUE.test(own) || BESIDE.test(clause)))) problems.push('시각을 확인해 주세요');
      if (/지난|요일|며칠/.test(own)) problems.push('날짜를 확인해 주세요');
      if (at > limit || times.some(x => x > limit)) problems.push('지금보다 늦은 시각이에요');
      const timeNote = stamp => (time.had ? dayNote(time, stamp) : [before ? '앞 기록과 같은 시각으로 넣었어요' : '지금 시각으로 넣었어요']);
      const several = times.length > 1 && !time.range, done = () => { if (times.length) before = times[times.length - 1]; };
      const denied = NOT.test(clause);
      // "두 번" with one time or none would become a single record.
      const count = own.match(/(\d|두|세|네|다섯)\s*번/), many = count ? Number(count[1]) || NUMBERS[count[1]] : 1;
      if (many > 1 && many !== times.length) problems.push(`${many}번이면 나눠서 기록해 주세요`);

      // "분유 1시에 100, 4시에 120": a time and an amount alone continue the feedings.
      const bare = milky && time.had && /^\s*(?:에|쯤|경)?\s*\d{2,3}\s*(?:ml)?\s*$/.test(own), kin = [...items].reverse().find(x => x.record.type === 'feeding')?.record.category;
      const feeding = denied ? null : feedingFrom(bare ? `${kin || parts.join(' ').match(/분유|모유|혼합/)?.[0] || '수유'} ${own.replace(/^\s*(?:에|쯤|경)/, '').trim().replace(/^(\d+)$/, '$1ml')}` : own, records, time.range ? minutesBetween(times[0], times[1]) : null);
      if (feeding) {
        const more = several && feeding.fields.amount && !/각각|씩/.test(own) ? ['시각이 여러 개예요. 양을 확인해 주세요'] : [];
        for (const t of several ? times : [at]) put({...feeding.fields, date: t}, [...problems, ...feeding.problems, ...more], [...timeNote(t), ...feeding.notes], clause, feeding.memo);
        done();
        continue;
      }
      const diaper = denied ? null : diaperFrom(own);
      if (diaper) {
        const same = last()?.record.type === 'diaper' && !time.had ? last() : null;
        // "기저귀 갈았어 응가" is one change told in two pieces.
        if (same && !diaper.category) continue;
        if (same && !same.record.category) { same.record.category = diaper.category; same.problems = same.problems.filter(x => x !== '종류를 골라 주세요'); continue; }
        for (const t of several ? times : [at]) put({...diaper, date: t}, [...problems, ...(diaper.category ? [] : ['종류를 골라 주세요'])], timeNote(t), clause);
        done();
        continue;
      }
      const length = time.range ? null : duration(own);
      if (!denied && (WAKE.test(own) || (time.until && SLEEP.test(own))) && !length) {
        const mine = [...items].reverse().find(x => x.record.type === 'sleep' && !x.record.end);
        if (mine) {
          if (at > mine.record.date) mine.record.end = at; else mine.problems.push('깬 시각을 확인해 주세요');
          mine.problems.push(...problems);
          done();
          continue;
        }
        const open = latestOpenSleep(records, at);
        if (open && at > open.date) items.push({record: {...open, end: at}, problems, notes: ['열려 있던 수면을 끝내요']});
        else put({type: 'sleep', date: at, end: '', category: sleepKind(own, at)}, [...problems, '잠든 시각을 확인해 주세요'], [], clause, `${at.slice(11)}에 깸`);
        done();
        continue;
      }
      if (!denied && SLEEP.test(own)) {
        let start = at, end = '', notes = timeNote(at);
        if (time.range) [start, end] = times;
        else if (length && !time.had) {
          if (before) { end = plus(at, length); problems.push('잠든 시각을 확인해 주세요'); }
          else { start = plus(now, -length); end = now; notes = ['방금 깬 것으로 넣었어요']; }
        } else if (length) end = plus(at, length);
        if (end && end > limit) problems.push('깬 시각이 지금보다 늦어요');
        // "자는 중" says it is asleep, not since when.
        if (!length && (!time.had ? !FELL.test(own) || /자는 중|자고 있/.test(own) : times[0] === now && /자는 중|자고 있/.test(own))) problems.push('잠든 시각을 확인해 주세요');
        // Ten in the morning until six in the evening is more likely last night told without "밤".
        if (end && daytime(start) && minutesBetween(start, end) > 5 * 60) problems.push('시각을 확인해 주세요');
        put({type: 'sleep', date: start, end, category: sleepKind(own, start)}, problems, notes, clause);
        before = end || (times.length ? start : before);
        continue;
      }
      // An amount or a length told after its record: "분유 먹었어 120", "낮잠 잤어 40분".
      const alone = clause.match(/^(\d{2,3})\s*(ml|분)?\s*(?:정도|쯤)?$/), previous = last()?.record;
      if (alone && previous?.type === 'feeding' && !previous.amount && !(previous.category === '모유' && !alone[2]) && !(previous.category === '분유' && alone[2] === '분')) {
        previous.amount = alone[1] + (alone[2] || 'ml');
        last().problems = last().problems.filter(x => x !== '양을 입력해 주세요');
        continue;
      }
      const lengthOnly = /^(?:\d+\s*시간)?\s*(?:\d+\s*분)?\s*(?:정도|쯤)?$/.test(clause) ? duration(clause) : null;
      if (lengthOnly && previous?.type === 'sleep' && !previous.end) {
        if (before) previous.end = plus(previous.date, lengthOnly); else { previous.end = previous.date; previous.date = plus(previous.end, -lengthOnly); last().notes = ['방금 깬 것으로 넣었어요']; }
        last().problems = last().problems.filter(x => x !== '잠든 시각을 확인해 주세요');
        if (previous.end > limit) last().problems.push('깬 시각이 지금보다 늦어요');
        continue;
      }
      // Not read. Beside a record it is kept in that record's memo; alone it is shown as it is.
      if (previous && !denied) { previous.memo = [previous.memo, clause].filter(Boolean).join(' · ').slice(0, 200); last().notes.push(`메모에 남겼어요: ${clause}`); }
      else if (denied) rest.push({kind: 'other', text: clause});
      else { waiting = [waiting, clause].filter(Boolean).join(' '); vague ||= VAGUE.test(clause); }
    }
    if (waiting) rest.push({kind: 'other', text: waiting});
    return {items: items.slice(0, 10), rest: rest.slice(0, 5)};
  }
  const parse = (text, now, records) => read(text, now, records).items;
  const api = {read, parse, normalize, clauses};
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.SomhouseQuickText = api;

  const H = SomhouseFeatures, ui = {text: '', items: null, rest: [], status: '', listening: false};
  const Recognition = root.SpeechRecognition || root.webkitSpeechRecognition;
  function listen() {
    if (!Recognition || ui.listening) return;
    const recognizer = new Recognition();
    recognizer.lang = 'ko-KR'; recognizer.interimResults = false; recognizer.maxAlternatives = 1;
    ui.listening = true; ui.status = '듣고 있어요… 말씀해 주세요.'; render();
    recognizer.onresult = event => { ui.text = String(event.results?.[0]?.[0]?.transcript || '').slice(0, INPUT_MAX); readText(); };
    recognizer.onerror = event => { ui.status = event.error === 'not-allowed' ? '마이크 권한을 허용해 주세요.' : '잘 듣지 못했어요. 다시 눌러 주세요.'; };
    recognizer.onend = () => { ui.listening = false; if (!editingScreen()) render(); };
    recognizer.start();
  }
  function readText() {
    const found = read(ui.text, Somhouse.localDateTime(), data.records);
    ui.items = found.items.length ? found.items : null;
    ui.rest = found.rest;
    ui.status = found.items.length ? '내용을 확인하고 저장해 주세요. 표시가 있는 항목은 고쳐서 저장해요.'
      : found.rest.some(x => x.kind !== 'other') ? '' : ui.text.trim() ? '기록으로 읽지 못했어요. 예처럼 수유·수면·기저귀와 시각을 적어 주세요.' : '기록할 내용을 적어 주세요.';
    render();
  }
  // What was not a record: each goes to its own screen, opened with the words filled in, for the person to save.
  const REST = {shopping: ['🛒 살 것으로 보여요', '구매 목록에 넣기'], schedule: ['📅 일정으로 보여요', '일정에 넣기'], handoff: ['📝 전달할 말로 보여요', '전달 메모로 남기기'], other: ['❓ 읽지 못했어요', '']};
  function restRow(x, i) {
    const [label, action] = REST[x.kind], when = x.kind === 'schedule' ? `${esc(x.date.replace('T', ' '))}${x.timed ? '' : ' (시각을 몰라 9시로 넣었어요)'} · ` : '';
    return `<div class="ai-proposal"><p><strong>${label}</strong><br>${when}${esc(x.title || x.text)}</p><div class="actions">${action ? `<button type="button" class="secondary small" data-qt-rest="${i}">${action}</button>` : ''}<button type="button" class="plain small" data-qt-skip="${i}">빼기</button></div></div>`;
  }
  async function useRest(x) {
    if (x.kind === 'shopping') { openForm('shopping', null, {title: x.title}); return true; }
    if (x.kind === 'schedule') { openForm('schedule', null, {date: x.date, title: x.title}); return true; }
    // A message already waiting for the next caregiver stays; this one is added after it.
    const waiting = shared?.settings?.handoff?.text || '', text = (waiting ? `${waiting} / ${x.title}` : x.title).slice(0, 200);
    if (!await sharedChange(async () => (await shared.handoff(text)).data)) return false;
    message('전달 메모를 남겼어요.');
    return true;
  }
  function line(r) {
    return r.type === 'diaper' && !r.category ? '🧷 기저귀' : desc(r, 'records');
  }
  function card() {
    if (shared?.readOnly) return '';
    const rows = (ui.items || []).map((x, i) => {
      const flags = [...x.problems.map(p => `<span class="badge warn">${esc(p)}</span>`), ...x.notes.map(n => `<span class="badge">${esc(n)}</span>`)].join(' ');
      return `<div class="ai-proposal"><p><strong>${line(x.record)}</strong><br><span class="caption">${esc(x.record.date.replace('T', ' '))}</span>${flags ? `<br>${flags}` : ''}</p><div class="actions"><button type="button" class="secondary small" data-qt-edit="${i}">${x.problems.length ? '고쳐서 저장' : '고치기'}</button><button type="button" class="plain small" data-qt-drop="${i}">빼기</button></div></div>`;
    }).join('');
    const ready = (ui.items || []).filter(x => !x.problems.length).length;
    const others = ui.rest.map(restRow).join('');
    const save = ui.items ? `<div class="actions">${ready ? `<button type="button" data-qt-save="1">${ready}건 저장</button>` : ''}<button type="button" class="plain" data-qt-cancel="1">모두 취소</button></div>` : '';
    const mic = Recognition ? `<button type="button" class="secondary" data-qt-mic="1"${ui.listening ? ' disabled' : ''} aria-label="말로 입력">🎤 ${ui.listening ? '듣는 중' : '말하기'}</button>` : '';
    return `<details class="card ai-help feature-form quicktext"${ui.text || ui.items || ui.rest.length ? ' open' : ''}><summary><strong>✍️ 한 줄로 기록</strong> <span class="caption">AI 키 없이 이 기기에서</span></summary><p class="caption">예: 새벽 3시 분유 120 먹고 4시에 잠 · 낮잠 40분 · 기저귀 거의 없어 · 내일 10시 소아과</p><textarea data-qt-input="1" maxlength="${INPUT_MAX}" placeholder="있었던 일을 편하게 적어 주세요">${esc(ui.text)}</textarea><div class="actions ai-help-actions">${mic}<button type="button" data-qt-read="1">정리하기</button></div>${Recognition ? '<p class="caption">🎤는 누른 뒤 말하는 동안만 듣고, 음성은 브라우저의 음성 인식 서비스로 전송될 수 있어요. 녹음을 저장하지 않아요.</p>' : ''}${ui.status ? `<p class="caption" role="status">${esc(ui.status)}</p>` : ''}${rows}${save}${others}</details>`;
  }
  async function saveAll() {
    let saved = 0;
    for (const x of (ui.items || []).filter(y => !y.problems.length)) {
      if (!await changeItem('records', {id: x.record.id || newId(), ...x.record})) break;
      saved++; ui.items = ui.items.filter(y => y !== x);
    }
    if (saved) {
      ui.status = `${saved}건 저장했어요.${ui.items.length ? ' 남은 항목은 고쳐서 저장해 주세요.' : ''}`;
      if (!ui.items.length) { ui.items = null; if (!ui.rest.length) ui.text = ''; }
    }
    render();
  }
  if (typeof document.addEventListener === 'function') document.addEventListener('input', event => {
    if (event.target?.dataset?.qtInput) ui.text = String(event.target.value || '').slice(0, INPUT_MAX);
  });
  H.register({
    id: 'quicktext',
    slots: {quick: card},
    reset() { Object.assign(ui, {text: '', items: null, rest: [], status: '', listening: false}); },
    async click(button) {
      const d = button.dataset || {};
      if (d.qtRead) { readText(); return true; }
      if (d.qtMic) { listen(); return true; }
      if (d.qtSave) { await saveAll(); return true; }
      if (d.qtCancel) { ui.items = null; ui.rest = []; ui.status = ''; render(); return true; }
      if (d.qtSkip !== undefined || d.qtRest !== undefined) {
        const x = ui.rest[Number(d.qtSkip ?? d.qtRest)];
        if (!x || (d.qtRest !== undefined && !await useRest(x))) return true;
        ui.rest = ui.rest.filter(y => y !== x);
        if (!ui.rest.length && !ui.items) { ui.text = ''; ui.status = ''; }
        render();
        return true;
      }
      if (d.qtDrop !== undefined) { ui.items = ui.items.filter((_, i) => i !== Number(d.qtDrop)); if (!ui.items.length) ui.items = null; render(); return true; }
      if (d.qtEdit !== undefined) {
        const x = ui.items?.[Number(d.qtEdit)];
        if (!x) return true;
        ui.items = ui.items.filter(y => y !== x); if (!ui.items.length) ui.items = null;
        if (x.record.id) openForm(x.record.type, data.records.find(r => r.id === x.record.id) ? x.record : null, {...x.record});
        else openForm(x.record.type, null, {...x.record});
        return true;
      }
      return false;
    },
  });
})(typeof window !== 'undefined' ? window : this);
