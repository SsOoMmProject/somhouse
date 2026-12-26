/* 일과표 · 주간 패턴 · 간격 패턴: tabs on the stats page in place of the 7-day pattern card.
   Only reads records; nothing is saved, so no family store is needed. */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const S = node ? require('../service.js') : root.Somhouse;
  // Longer gaps are almost always a missing record, so they would only distort the bars (same rule as the stats average).
  const MAX_FEED_GAP = 8 * 60, MAX_WAKE_GAP = 6 * 60;
  const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

  // Group gaps by the day they end on, oldest day first, over the last `days` days.
  function byDay(gaps, days, today) {
    return Array.from({length: days}, (_, i) => S.addDays(today, i + 1 - days)).map(day => {
      const list = gaps.filter(g => g.to.slice(0, 10) === day);
      return {day, gaps: list, average: list.length ? Math.round(list.reduce((s, g) => s + g.minutes, 0) / list.length) : null};
    });
  }
  // Time from one feeding to the next; the gap belongs to the later feeding (that is the record a tap opens).
  function feedingGaps(records, days, now = new Date()) {
    const current = S.localDateTime(now);
    const feeds = records.filter(x => x.type === 'feeding' && x.date && x.date <= current).sort((a, b) => a.date.localeCompare(b.date));
    const gaps = feeds.slice(1).map((x, i) => ({id: x.id, from: feeds[i].date, to: x.date, minutes: S.sleepMinutes({date: feeds[i].date, end: x.date})}))
      .filter(g => g.minutes !== null && g.minutes <= MAX_FEED_GAP);
    return byDay(gaps, days, current.slice(0, 10));
  }
  // Time awake: from the latest wake-up to the next time asleep. A sleep inside another one, or after a sleep with
  // no wake time, has no gap. The gap belongs to the sleep that starts it.
  function wakeGaps(records, days, now = new Date()) {
    const current = S.localDateTime(now), gaps = [];
    const sleeps = records.filter(x => x.type === 'sleep' && x.date && x.date <= current).sort((a, b) => a.date.localeCompare(b.date));
    let awake = null;
    for (const x of sleeps) {
      if (awake && x.date >= awake) {
        const minutes = S.sleepMinutes({date: awake, end: x.date});
        if (minutes !== null && minutes <= MAX_WAKE_GAP) gaps.push({id: x.id, from: awake, to: x.date, minutes});
      }
      if (S.sleepMinutes(x) === null) { if (!x.end) awake = null; continue; }
      if (!awake || x.end > awake) awake = x.end;
    }
    return byDay(gaps, days, current.slice(0, 10));
  }
  // One day in time order: sleeps (split at midnight), feedings, diapers, activities and other features' records.
  function dayEntries(records, day, extra = [], now = new Date()) {
    const s = S.daySegments(records, day, now), start = day + 'T00:00', current = S.localDateTime(now);
    const started = id => records.find(x => x.id === id)?.date || start;
    const list = [
      ...s.sleeps.map(x => ({kind: 'sleep', id: x.id, at: x.from, to: x.to, open: x.open, before: started(x.id) < start, category: x.category})),
      ...s.feedings.map(x => ({kind: 'feed', id: x.id, at: x.at, category: x.category, amount: x.amount})),
      ...s.diapers.map(x => ({kind: 'diaper', id: x.id, at: x.at, category: x.category})),
      ...s.activities.map(x => ({kind: 'activity', id: x.id, at: x.at, category: x.category, end: records.find(r => r.id === x.id)?.end || ''})),
      ...extra.filter(x => x && typeof x.date === 'string' && x.date.slice(0, 10) === day && x.date <= current)
        .map(x => ({kind: 'other', at: S.sleepMinutes({date: start, end: x.date}) ?? 0, text: String(x.text || ''), page: String(x.page || '')})),
    ];
    const order = {sleep: 0, feed: 1, diaper: 2, activity: 3, other: 4};
    return list.sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind]);
  }

  const calc = {MAX_FEED_GAP, MAX_WAKE_GAP, feedingGaps, wakeGaps, dayEntries};
  if (node) { module.exports = calc; return; }
  const host = root.SomhouseFeatures;
  if (!host) return;

  const ui = {tab: 'week', day: ''};
  // A 22px mark covers about 37 minutes of the 864px day, so closer marks in one lane are moved apart to stay tappable.
  const MARK_MINUTES = 37;
  function spread(list) {
    const place = list.map(x => x.at);
    for (let i = 1; i < place.length; i++) place[i] = Math.max(place[i], place[i - 1] + MARK_MINUTES);
    // Push back up from the end so a late cluster stays inside the day.
    for (let i = place.length - 1, limit = 1440; i >= 0; i--) { place[i] = Math.max(0, Math.min(place[i], limit)); limit = place[i] - MARK_MINUTES; }
    return place;
  }
  const hm =m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const pct = m => (m / 1440 * 100).toFixed(2);
  const today = () => S.localDateTime().slice(0, 10);
  const weekday = day => WEEK[new Date(day + 'T12:00').getDay()];
  const shortDay = day => day === today() ? '오늘' : day === S.addDays(today(), -1) ? '어제' : `${Number(day.slice(5, 7))}/${Number(day.slice(8))} ${weekday(day)}`;
  const editAttrs = (id, text) => `data-action="edit" data-key="records" data-id="${esc(id)}" title="${esc(text)}" aria-label="${esc(text)}"`;
  const icon = {sleep: '😴', feed: '🍼', diaper: '🧷', activity: '🧸', other: '📝'};
  function describe(x) {
    if (x.kind === 'sleep') return `${x.category || '수면'} ${x.before ? '전날부터' : hm(x.at)}~${x.open ? '자는 중' : x.to >= 1440 ? '다음 날' : hm(x.to)}`;
    if (x.kind === 'feed') return `수유 ${hm(x.at)} ${[x.category, x.amount].filter(Boolean).join(' ')}`;
    if (x.kind === 'diaper') return `기저귀 ${hm(x.at)} ${x.category || ''}`.trim();
    if (x.kind === 'activity') return `${x.category || '활동'} ${hm(x.at)}${x.end ? '~' + x.end.slice(11) : ''}`;
    return `${hm(x.at)} ${x.text}`;
  }

  function tabs() {
    const list = [['day', '일과표'], ['week', '주간 패턴'], ['gap', '간격 패턴']];
    return `<div class="quick fx-pt-tabs" role="tablist" aria-label="패턴 보기">${list.map(([id, label]) => `<button type="button" class="secondary" role="tab" data-fx-pattern-tab="${id}" aria-selected="${ui.tab === id}" aria-pressed="${ui.tab === id}">${label}</button>`).join('')}</div>`;
  }

  function dayView() {
    const now = new Date(), current = S.localDateTime(now), latest = current.slice(0, 10);
    const day = DAY_RE.test(ui.day) && ui.day < latest ? ui.day : latest;
    const entries = dayEntries(host.records(), day, host.timeline(), now);
    const placed = new Map();
    // Activities share the last lane with the other features' records.
    for (const kinds of [['feed'], ['diaper'], ['activity', 'other']]) {
      const lane = entries.filter(x => kinds.includes(x.kind));
      spread(lane).forEach((at, i) => placed.set(lane[i], at));
    }
    const marks = entries.map(x => {
      const text = describe(x);
      if (x.kind === 'sleep') {
        const height = Math.max(1.2, (x.to - x.at) / 14.4).toFixed(2);
        return `<button type="button" class="fx-sleep${x.open ? ' open' : ''}" style="top:${pct(x.at)}%;height:${height}%" ${editAttrs(x.id, text)}><span>${esc(x.before ? '00:00' : hm(x.at))}</span></button>`;
      }
      const at = placed.get(x), moved = at !== x.at ? ' moved' : '';
      // A lane is about 60px on a phone: no 'ml' (the lane says feeding), and a longer word ends in … after the time.
      const label = `${hm(x.at)}${x.kind === 'feed' && x.amount ? ' ' + x.amount.replace(/\s*ml$/i, '') : ['diaper', 'activity'].includes(x.kind) ? ' ' + (x.category || '') : ''}`;
      if (x.kind === 'other') return `<button type="button" class="fx-mark fx-other${moved}" style="top:${pct(at)}%" data-page="${esc(x.page)}" title="${esc(text)}" aria-label="${esc(text)}">${esc(hm(x.at))}</button>`;
      return `<button type="button" class="fx-mark fx-${x.kind}${moved}" style="top:${pct(at)}%" ${editAttrs(x.id, text)}><span>${esc(label.trim())}</span></button>`;
    }).join('');
    const hours = Array.from({length: 9}, (_, i) => i * 3).map(h => `<span class="fx-hour" style="top:${(h / 24 * 100).toFixed(2)}%">${h}시</span>`).join('');
    const nowLine = day === latest ? `<span class="fx-now" style="top:${pct(S.sleepMinutes({date: day + 'T00:00', end: current}) ?? 0)}%" aria-hidden="true"></span>` : '';
    const lines = entries.map(x => x.kind === 'other'
      ? `<li><button type="button" class="plain fx-line" data-page="${esc(x.page)}">${icon.other} ${esc(describe(x))}</button></li>`
      : `<li><button type="button" class="plain fx-line" ${editAttrs(x.id, describe(x) + ' 수정')}>${icon[x.kind]} ${esc(describe(x))}</button></li>`).join('');
    const prev = S.addDays(day, -1), next = S.addDays(day, 1);
    const nav = `<div class="cal-nav fx-pt-nav"><button type="button" class="plain" data-fx-pattern-day="${prev}" aria-label="이전 날">‹</button><h2>${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일 (${weekday(day)})</h2>`
      + `<button type="button" class="plain" data-fx-pattern-day="${day < latest ? next : day}" aria-label="다음 날"${day < latest ? '' : ' disabled'}>›</button></div>`;
    const back = day < latest ? `<button type="button" class="plain small" data-fx-pattern-day="${latest}">오늘로</button>` : '';
    return `<section class="card pattern fx-pt-day" aria-label="일과표">${nav}${back}<p class="caption"><span class="lg sleep"></span>수면 <span class="lg feed"></span>수유 <span class="lg diaper"></span>기저귀 <span class="lg activity"></span>놀이·터미타임 · 표시를 누르면 그 기록을 고칠 수 있어요. 시각이 가까운 기록은 조금 아래로 비켜 그려요.</p>`
      + `<div class="fx-lanes" aria-hidden="true"><span>수면</span><span>수유</span><span>기저귀</span><span>활동·기타</span></div>`
      + `<div class="fx-day"><div class="fx-area">${hours}${nowLine}${marks}</div></div>`
      + `<h3>시각 순서</h3>${lines ? `<ol class="fx-lines">${lines}</ol>` : '<p class="empty">이 날의 기록이 없어요.</p>'}</section>`;
  }

  function gapRows(rows, cls, what) {
    const html = [...rows].reverse().map(row => {
      const bars = row.gaps.map(g => {
        const text = `${what} ${S.duration(g.minutes)} (${g.from.slice(11)}→${g.to.slice(11)})`;
        // The button fills the whole track so a short gap is as easy to tap as a long one.
        return `<button type="button" class="fx-gap ${cls}" ${editAttrs(g.id, text)}><span style="height:${Math.max(4, g.minutes / MAX_FEED_GAP * 100).toFixed(1)}%"></span></button>`;
      }).join('');
      return `<div class="pt-row fx-gap-row"><span class="pt-day">${esc(shortDay(row.day))}</span><div class="fx-gap-track">${bars || '<span class="pt-empty">기록 없음</span>'}</div><span class="fx-gap-avg">${row.average === null ? '—' : esc(S.duration(row.average))}</span></div>`;
    }).join('');
    const all = rows.flatMap(r => r.gaps), avg = all.length ? S.duration(Math.round(all.reduce((s, g) => s + g.minutes, 0) / all.length)) : '—';
    return {html, avg, count: all.length};
  }
  function gapView() {
    const days = typeof statsDays !== 'undefined' && [7, 30].includes(statsDays) ? statsDays : 7, now = new Date();
    const periods = [7, 30].map(n => `<button type="button" data-stats-days="${n}" class="secondary" aria-pressed="${n === days}">${n}일</button>`).join('');
    const feed = gapRows(feedingGaps(host.records(), days, now), 'feed', '수유 간격');
    const wake = gapRows(wakeGaps(host.records(), days, now), 'wake', '깨어 있던 시간');
    const block = (title, part, note) => `<h3>${title}</h3><p class="caption">${days}일 평균 <strong>${esc(part.avg)}</strong> · ${part.count}번 · ${note}</p><div class="pt-rows">${part.html}</div>`;
    return `<section class="card pattern fx-pt-gap" aria-label="간격 패턴"><h2>간격 패턴</h2><div class="quick stats-period" aria-label="조회 기간">${periods}</div>`
      + `<p class="caption">막대 하나가 간격 한 번이에요. 위 끝까지가 8시간이고, 오른쪽은 그날 평균이에요. 막대를 누르면 그 기록을 고칠 수 있어요.</p>`
      + block('🍼 수유 사이 간격', feed, '8시간 넘게 비면 빠진 기록으로 보고 빼요.')
      + block('😴 깬 뒤 다시 잠들기까지', wake, '6시간 넘게 비면 빠진 기록으로 보고 빼요.')
      + `</section>`;
  }

  const CSS = `.fx-pt-tabs{margin:4px 0 8px}.fx-pt-tabs button[aria-pressed="true"]{outline:2px solid currentColor;outline-offset:-2px}
.fx-pt-nav h2{margin:0}.fx-pt-nav button[disabled]{opacity:.3}
.fx-lanes{display:flex;margin:6px 0 0 44px;font-size:12px;color:var(--muted)}.fx-lanes span{flex:1}
.fx-day{padding:12px 0;margin:4px 0 14px 44px}
.fx-area{position:relative;height:864px;background:repeating-linear-gradient(180deg,var(--track) 0 35px,var(--track-line) 35px 36px);border-radius:8px}
.fx-hour{position:absolute;left:-44px;width:38px;text-align:right;font-size:11px;color:var(--muted);transform:translateY(-50%)}
.fx-day button{position:absolute;min-height:0;border:0;cursor:pointer;padding:0}
.fx-sleep{left:2%;width:22%;background:var(--chart-sleep);border-radius:6px;color:#fff;font-size:11px;text-align:left;overflow:hidden}.fx-sleep span{display:block;padding:2px 4px}
.fx-day .fx-sleep{min-height:22px}
.fx-sleep.open{background:repeating-linear-gradient(45deg,var(--chart-sleep) 0 4px,var(--chart-sleep-soft) 4px 8px)}
.fx-mark{height:22px;margin-top:-11px;max-width:23%;box-sizing:border-box;padding:0 5px!important;border-radius:11px;color:#fff;font-size:11px;z-index:1}.fx-mark span{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.fx-mark.moved{box-shadow:-3px 0 0 var(--track-line)}
.fx-feed{left:26%;background:var(--chart-feed)}.fx-diaper{left:51%;background:var(--chart-diaper)}.fx-activity{left:76%;background:var(--chart-activity)}.fx-other{left:76%;background:#6f8f7a}
.fx-now{position:absolute;left:0;right:0;border-top:2px solid #c9503c;z-index:2;pointer-events:none}
.fx-lines{list-style:none;padding:0;margin:0}.fx-line{width:100%;text-align:left;min-height:44px}
.fx-gap-row .fx-gap-track{position:relative;flex:1;min-width:0;height:64px;display:flex;align-items:stretch;gap:3px;padding:0 2px;overflow-x:auto;overflow-y:hidden;background:repeating-linear-gradient(0deg,var(--track) 0 calc(25% - 1px),var(--track-line) calc(25% - 1px) 25%);border-radius:6px}
.fx-gap{flex:1 0 16px;max-width:28px;height:100%;min-height:0;padding:0;border:0;background:transparent;cursor:pointer;display:flex;align-items:flex-end}
.fx-gap span{display:block;width:100%;border-radius:3px 3px 0 0}.fx-gap.feed span{background:var(--chart-feed)}.fx-gap.wake span{background:var(--chart-sleep)}
.fx-gap-avg{width:76px;flex:none;font-size:12px;color:var(--text-body);text-align:right}`;

  host.register({
    id: 'patterns',
    init() { host.style('patterns', CSS); },
    replaces: what => what === 'day-pattern',
    slots: {
      pattern() {
        const body = ui.tab === 'day' ? dayView() : ui.tab === 'gap' ? gapView() : typeof patternView === 'function' ? patternView() : '';
        return tabs() + body;
      },
    },
    click(button) {
      const d = button.dataset || {};
      if (d.fxPatternTab) {
        if (['day', 'week', 'gap'].includes(d.fxPatternTab)) { ui.tab = d.fxPatternTab; if (d.fxPatternTab === 'day') ui.day = ''; }
        render();
        return true;
      }
      if (d.fxPatternDay !== undefined) {
        const latest = today();
        if (DAY_RE.test(d.fxPatternDay)) ui.day = d.fxPatternDay >= latest ? '' : d.fxPatternDay;
        render();
        return true;
      }
      return false;
    },
    reset() { ui.tab = 'week'; ui.day = ''; },
  });
})(typeof window !== 'undefined' ? window : this);
