'use strict';
/* Pumped milk: how much, when, and what is still in the fridge or freezer. "먹였어요" records the feeding and takes the
   pack out in one tap. It shows how long a pack has been kept and never says whether that is still fine to use. */
(function (root) {
  const MAX_ML = 500, FUTURE_MINUTES = 10, PLACES = ['냉장', '냉동'], DAYS = 7;
  const minute = stamp => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(stamp || ''); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) / 60000 : null; };
  const number = v => { const n = Number(String(v ?? '').trim() || 0); return Number.isFinite(n) ? n : NaN; };
  const totalOf = x => Math.round((number(x?.left) + number(x?.right)) * 10) / 10;
  const valid = x => Boolean(x && typeof x.id === 'string' && minute(x.at) !== null && totalOf(x) > 0);
  function check({left, right, at}, now) {
    const sides = [number(left), number(right)];
    if (sides.some(v => Number.isNaN(v) || v < 0 || v > MAX_ML)) return `한쪽에 0~${MAX_ML}ml로 적어 주세요.`;
    if (!(sides[0] + sides[1] > 0)) return '유축한 양을 적어 주세요.';
    if (minute(at) === null) return '시각을 확인해 주세요.';
    return minute(at) > minute(now) + FUTURE_MINUTES ? '지금보다 늦은 시각은 기록할 수 없어요.' : '';
  }
  // Packs still kept, oldest first.
  const kept = list => list.filter(x => valid(x) && PLACES.includes(x.place) && !x.used).sort((a, b) => minute(a.at) - minute(b.at));
  // Total and count for each of the last days, today last.
  function daily(list, today) {
    const [y, m, d] = today.split('-').map(Number);
    return Array.from({length: DAYS}, (_, i) => {
      const day = new Date(Date.UTC(y, m - 1, d - (DAYS - 1 - i))).toISOString().slice(0, 10), of = list.filter(x => valid(x) && x.at.startsWith(day));
      return {day, count: of.length, ml: of.reduce((sum, x) => sum + totalOf(x), 0)};
    });
  }
  const api = {totalOf, check, kept, daily};
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  const H = SomhouseFeatures, ui = {status: ''};
  const entries = () => H.items('pumping').filter(valid);
  const short = v => v.slice(5).replace('-', '/').replace('T', ' ');
  const ago = at => { const n = minute(Somhouse.localDateTime()) - minute(at); return n < 1 ? '방금' : n < 2880 ? `${Somhouse.duration(n)} 전` : `${Math.floor(n / 1440)}일 전`; };
  const sides = x => (number(x.left) && number(x.right) ? ` (왼쪽 ${esc(x.left)} · 오른쪽 ${esc(x.right)})` : number(x.left) ? ' (왼쪽)' : ' (오른쪽)');
  const sum = list => list.reduce((total, x) => total + totalOf(x), 0).toLocaleString('ko-KR');
  function homeCard() {
    const list = kept(entries());
    if (shared?.readOnly || !list.length) return '';
    const first = list[0];
    return `<section class="card pumping-card" aria-label="보관 중인 모유"><h2>🥛 보관 중인 모유 ${list.length}팩 · ${sum(list)}ml</h2><p>가장 먼저 유축한 것: <b>${esc(short(first.at))}</b> · ${esc(totalOf(first))}ml · ${esc(first.place)} · ${esc(ago(first.at))}</p><div class="actions"><button type="button" class="small" data-pump-feed="${esc(first.id)}">이것 먹였어요</button><button type="button" class="secondary small" data-page="pumping">유축 기록·전체 보기</button></div></section>`;
  }
  const timeline = () => entries().map(x => ({date: x.at, page: 'pumping', text: `🥛 유축 · ${totalOf(x)}ml${PLACES.includes(x.place) ? ` · ${x.place}` : ''}`}));
  function pageView() {
    const now = Somhouse.localDateTime(), all = entries(), keptNow = kept(all), days = daily(all, now.slice(0, 10)), most = Math.max(1, ...days.map(x => x.ml));
    const form = shared.readOnly ? '' : `<section class="card feature-form" aria-label="유축 기록"><h2>새 유축</h2><div class="pump-sides"><label class="field">왼쪽 (ml)<input id="pump-left" type="number" inputmode="decimal" min="0" max="${MAX_ML}" placeholder="예: 60"></label><label class="field">오른쪽 (ml)<input id="pump-right" type="number" inputmode="decimal" min="0" max="${MAX_ML}" placeholder="예: 50"></label></div><label class="field">시각<input id="pump-at" type="datetime-local" value="${esc(now)}"></label><p class="caption">어디에 두었나요? 누르면 바로 저장돼요.</p><div class="quick">${PLACES.map(p => `<button type="button" data-pump-save="${p}">${p === '냉장' ? '🧊' : '❄️'} ${p} 보관</button>`).join('')}<button type="button" class="secondary" data-pump-save="none">보관 안 함</button></div>${ui.status ? `<p class="caption" role="status">${esc(ui.status)}</p>` : ''}</section>`;
    const packs = keptNow.map(x => `<div class="item"><strong>${esc(totalOf(x))}ml</strong>${sides(x)} <span class="badge">${esc(x.place)}</span><p>${esc(short(x.at))} · ${esc(ago(x.at))}</p>${shared.readOnly ? '' : `<div class="actions"><button type="button" class="small" data-pump-feed="${esc(x.id)}">먹였어요</button><button type="button" class="plain small" data-pump-drop="${esc(x.id)}">버렸어요</button></div>`}</div>`).join('');
    const rows = days.map(x => `<tr><td>${esc(x.day.slice(5).replace('-', '/'))}</td><td>${x.count}회</td><td>${x.ml.toLocaleString('ko-KR')}ml <span class="pump-bar" style="width:${Math.round(x.ml / most * 60)}px"></span></td></tr>`).join('');
    const log = [...all].sort((a, b) => minute(b.at) - minute(a.at)).slice(0, 60).map(x => `<div class="item"><strong>🥛 ${esc(totalOf(x))}ml</strong>${sides(x)}<p>${esc(x.at.replace('T', ' '))}${x.by ? ` · ${esc(shortName(x.by))}` : ''} · ${x.used ? `${x.dropped ? '버림' : '먹임'} ${esc(short(x.used))}` : PLACES.includes(x.place) ? `${esc(x.place)} 보관 중` : '보관 안 함'}</p>${shared.readOnly ? '' : `<button type="button" class="plain small" data-pump-remove="${esc(x.id)}">지우기</button>`}</div>`).join('');
    return `<h1>유축</h1>${form}<h2 class="section-head">보관 중 ${keptNow.length ? `${keptNow.length}팩 · ${sum(keptNow)}ml` : ''}</h2>${packs || '<div class="card empty">보관 중인 모유가 없어요.</div>'}<p class="caption">먼저 유축한 것부터 보여요. 얼마나 두었는지만 알려 드리고, 먹여도 되는지는 판단하지 않아요. 보관 기간은 병원이나 공식 안내를 확인해 주세요.</p><h2 class="section-head">최근 ${DAYS}일</h2><section class="card"><table class="stats-table"><thead><tr><th>날짜</th><th>횟수</th><th>양</th></tr></thead><tbody>${rows}</tbody></table></section><h2 class="section-head">기록</h2>${log || '<div class="card empty">아직 기록이 없어요.</div>'}<button class="plain" data-page="home">← 홈으로</button>`;
  }
  async function save(place) {
    const now = Somhouse.localDateTime(), get = id => String(document.querySelector('#' + id)?.value || '').trim();
    const entry = {left: get('pump-left'), right: get('pump-right'), at: get('pump-at').slice(0, 16)}, problem = check(entry, now);
    if (problem) { ui.status = problem; render(); return; }
    const item = {id: newId(), at: entry.at, left: String(number(entry.left)), right: String(number(entry.right)), place: PLACES.includes(place) ? place : '', by: H.signature()};
    if (await H.save('pumping', item)) { ui.status = `${totalOf(item)}ml를 기록했어요.${item.place ? ` ${item.place}에 보관 중으로 표시해요.` : ''}`; render(); }
  }
  // The feeding and the pack change together, and one undo brings both back.
  async function feed(x) {
    const now = Somhouse.localDateTime(), asleep = openSleep(now), record = {id: newId(), type: 'feeding', date: now, category: '모유', amount: `${totalOf(x)}ml`, memo: `유축 ${short(x.at)} (${x.place})`};
    if (!await changeItem('records', record)) return;
    if (!await H.save('pumping', {...x, used: now})) { await changeItem('records', record, true); render(); return; }
    render();
    const woke = asleep && data.records.find(r => r.id === asleep.id && r.end), [undo, edit] = undoActions(record, woke);
    showToast(`모유 ${record.amount} 먹인 것으로 기록했어요`, [{label: undo.label, run: async () => { if (await H.save('pumping', x)) await undo.run(); }}, edit]);
  }
  H.register({
    id: 'pumping',
    init() { H.style('pumping', '.pumping-card{min-height:0;margin-bottom:14px}.pumping-card h2{margin:0 0 4px;font-size:17px}.pump-sides{display:grid;grid-template-columns:1fr 1fr;gap:10px}.pump-bar{display:inline-block;height:8px;border-radius:4px;background:#b9cbbf;vertical-align:middle}'); },
    slots: {home: homeCard},
    entry: {label: '🥛 유축', page: 'pumping'},
    timeline,
    pages: {pumping: {title: '유축', view: pageView}},
    reset() { ui.status = ''; },
    async click(button) {
      const d = button.dataset || {}, find = id => entries().find(x => x.id === id);
      if (d.pumpSave) { await save(d.pumpSave); return true; }
      if (d.pumpFeed) { const x = find(d.pumpFeed); if (x && !x.used) await feed(x); return true; }
      if (d.pumpDrop) {
        const x = find(d.pumpDrop);
        if (x && confirm('버린 것으로 표시할까요? 수유 기록은 만들지 않아요.') && await H.save('pumping', {...x, used: Somhouse.localDateTime(), dropped: true})) render();
        return true;
      }
      if (d.pumpRemove) { if (confirm('이 유축 기록을 지울까요?') && await H.remove('pumping', d.pumpRemove)) render(); return true; }
      return false;
    },
  });
})(typeof window !== 'undefined' ? window : this);
