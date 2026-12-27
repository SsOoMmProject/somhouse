/* The home screen for a Nest Hub: display.html#key=… . Reads GET /api/display and never writes.
   The server's clock is used, because a cast page does not always know the time zone of the home. */
(function (root) {
  'use strict';
  const S = typeof require === 'function' ? require('./service.js') : root.Somhouse;
  const REFRESH = 30000, LATE = 3 * 60000, OPEN_SLEEP = 16 * 60;
  const WEEK = '일월화수목금토';

  function at(stamp) {
    const [d, t] = stamp.split('T'), [y, m, day] = d.split('-').map(Number), [h, mi, s] = (t || '00:00').split(':').map(Number);
    return new Date(y, m - 1, day, h, mi, s || 0);
  }
  const minutes = (from, to) => S.sleepMinutes({date: from, end: to}) || 0;
  const since = (from, now) => { const m = minutes(from, now); return m < 1 ? '방금' : S.duration(m); };
  // The time alone for today, with the day in front of it for anything else.
  function when(stamp, now) {
    const day = stamp.slice(0, 10), time = stamp.slice(11, 16), today = now.slice(0, 10);
    if (day === today) return time;
    if (day === S.addDays(today, -1)) return `어제 ${time}`.trim();
    if (day === S.addDays(today, 1)) return `내일 ${time}`.trim();
    return `${Number(day.slice(5, 7))}/${Number(day.slice(8))} ${time}`.trim();
  }

  function feedingTile(records, now, alarm) {
    const last = records.filter(x => x.type === 'feeding').pop();
    if (!last) return {name: '🍼 마지막 수유', head: '기록 없음', what: '', hint: ''};
    const next = S.nextFeeding(records, at(now));
    const hint = alarm ? `⏰ 밥 알람 ${when(alarm, now)}` : next ? `다음 예상 ${when(next.at, now)} 무렵` : '';
    const ago = since(last.date, now);
    return {name: '🍼 마지막 수유', head: ago === '방금' ? ago : `${ago} 전`, what: `${when(last.date, now)} · ${[last.category, last.amount].filter(Boolean).join(' ')}`, hint};
  }
  function sleepTile(records, now) {
    const sleeps = records.filter(x => x.type === 'sleep');
    // Same rule as the app and the server: the latest sleep without a wake time, at most 16 hours old.
    const open = sleeps.filter(x => !x.end && minutes(x.date, now) <= OPEN_SLEEP).pop();
    if (open) return {name: '😴 자는 중', head: `${since(open.date, now)}째`.replace('방금째', '방금 잠듦'), what: `${when(open.date, now)}부터 · ${open.category || '수면'}`, hint: ''};
    const last = sleeps.pop();
    if (!last) return {name: '😴 마지막 수면', head: '기록 없음', what: '', hint: ''};
    const slept = S.sleepMinutes(last), awake = last.end && last.end <= now ? since(last.end, now) : '';
    return {name: awake ? '☀️ 깨어 있음' : '😴 마지막 수면', head: awake ? (awake === '방금' ? '방금 깸' : awake) : '깬 시각 미입력',
            what: `${last.category || '수면'}${slept === null ? '' : ' ' + S.duration(slept)} · ${when(last.date, now)}${last.end ? '~' + last.end.slice(11, 16) : ''}`, hint: ''};
  }
  function diaperTile(records, now) {
    const list = records.filter(x => x.type === 'diaper'), last = list[list.length - 1];
    if (!last) return {name: '🧷 마지막 기저귀', head: '기록 없음', what: '', hint: ''};
    const poo = S.lastPoo(list, at(now)), ago = since(last.date, now);
    return {name: '🧷 마지막 기저귀', head: ago === '방금' ? ago : `${ago} 전`, what: `${when(last.date, now)} · ${last.category || ''}`,
            hint: poo && poo !== last ? `마지막 대변 ${when(poo.date, now)}` : ''};
  }
  function todayLines(records, now) {
    const day = now.slice(0, 10), t = S.rangeSummary(records, day, day, at(now)), out = [];
    out.push(['🍼', [`${t.count}회`, t.measuredCount ? `${t.volume.toLocaleString('ko-KR')}ml` : '', t.timedCount ? `직수 ${t.minutes}분` : ''].filter(Boolean).join(' · ')]);
    out.push(['😴', t.sleepTimed ? S.duration(t.sleepMinutes) : t.sleepCount ? `${t.sleepCount}회` : '기록 없음']);
    out.push(['🧷', t.diaperCount ? `${t.diaperCount}회 (소변 ${t.peeCount} · 대변 ${t.pooCount})` : '0회']);
    return out;
  }
  function planLines(data, now) {
    const today = now.slice(0, 10);
    const plans = data.plans.filter(x => x.allDay ? (x.end || x.date).slice(0, 10) >= today : (x.end || x.date) >= now).map(x => {
      const begun = x.date.slice(0, 10) < today;
      return [begun ? '진행 중' : x.allDay ? (x.date.slice(0, 10) === today ? '오늘' : when(x.date.slice(0, 10), now)) : when(x.date, now), x.title];
    });
    const lines = plans.slice(0, data.note ? 3 : 4);
    if (!lines.length) lines.push(['', '일주일 안에 예정된 일정이 없어요']);
    if (data.note) lines.push(['📝', data.note.replace(/\s+/g, ' ')]);
    return lines;
  }
  function view(data, now) {
    const records = data.records.filter(x => x.date <= now), hour = Number(now.slice(11, 13));
    return {night: hour >= 20 || hour < 7, day: `${Number(now.slice(5, 7))}월 ${Number(now.slice(8, 10))}일 ${WEEK[at(now).getDay()]}요일`, clock: now.slice(11, 16),
            tiles: [feedingTile(records, now, data.alarm), sleepTile(records, now), diaperTile(records, now)],
            today: todayLines(records, now), plans: planLines(data, now)};
  }
  const api = {view, when};
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  const $ = id => document.getElementById(id);
  const key = (/(?:^#|&)key=([\w-]+)/.exec(location.hash) || [])[1] || '';
  let data = null, ahead = 0, fresh = 0, trouble = '';
  // Text only: titles come from a calendar that other people can write to.
  function add(parent, tag, text, name) { const el = document.createElement(tag); el.textContent = text; if (name) el.className = name; parent.append(el); return el; }
  function lines(id, title, rows) {
    const box = $(id); box.textContent = ''; add(box, 'h2', title);
    for (const [mark, text] of rows) { const p = add(box, 'p', ''); if (mark) add(p, 'b', mark + ' '); p.append(text); }
  }
  function draw() {
    const late = !fresh || Date.now() - fresh > LATE;
    if (data) {
      const v = view(data, S.localDateTime(new Date(Date.now() + ahead)));
      document.documentElement.classList.toggle('night', v.night);
      $('day').textContent = `솜하우스 · ${v.day}`; $('clock').textContent = v.clock;
      const tiles = $('tiles'); tiles.textContent = '';
      for (const t of v.tiles) {
        const box = add(tiles, 'div', '');
        add(box, 'p', t.name, 'name'); add(box, 'strong', t.head);
        if (t.what) add(box, 'p', t.what, 'what');
        if (t.hint) add(box, 'p', t.hint, 'hint');
      }
      lines('today', '오늘', v.today); lines('plans', '다가오는 일정', v.plans);
    }
    const last = fresh ? S.localDateTime(new Date(fresh + ahead)).slice(11) : '';
    $('state').className = trouble && late ? 'late' : '';
    $('state').textContent = trouble && late ? `⚠️ ${trouble}${last ? ` · ${last} 이후 기록은 아직 안 보여요` : ''}` : last ? `🔄 ${last} 업데이트` : '불러오고 있어요…';
  }
  async function load() {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 20000);
    try {
      const response = await fetch('/api/display', {headers: {Authorization: 'Bearer ' + key}, cache: 'no-store', signal: stop.signal});
      if (response.status === 401) { data = null; fresh = 0; $('tiles').textContent = $('today').textContent = $('plans').textContent = ''; throw new Error('화면 연결이 해제됐어요. 맥미니에서 다시 연결해 주세요.'); }
      if (!response.ok) throw new Error('맥미니가 응답하지 않아요. 다시 연결하고 있어요');
      data = await response.json(); fresh = Date.now(); ahead = at(data.now).getTime() - fresh; trouble = '';
    } catch (error) {
      trouble = /[가-힣]/.test(error.message) ? error.message : '맥미니에 연결하지 못했어요. 다시 연결하고 있어요';
    } finally { clearTimeout(timer); }
    draw();
  }
  load(); setInterval(load, REFRESH); setInterval(draw, 5000);
})(typeof window !== 'undefined' ? window : this);
