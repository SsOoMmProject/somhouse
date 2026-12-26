'use strict';
/* First foods: what the baby ate and which ingredients were new. A meal can be copied and saved again, because the same
   porridge is served for days. What was seen afterwards is written down as it was; Somhouse makes no judgement. */
(function (root) {
  const MAX = {foods: 12, food: 20, amount: 20, memo: 200}, FUTURE_MINUTES = 10, MOODS = ['잘 먹음', '보통', '조금만'], NEW_DAYS = 3;
  const minute = stamp => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(stamp || ''); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) / 60000 : null; };
  const key = food => String(food).replace(/\s+/g, '').toLowerCase();
  // "쌀미음, 소고기 / 애호박" → the ingredients, each once.
  function foodsOf(text) {
    const seen = new Set(), list = [];
    for (const raw of String(text || '').split(/[,，·/+\n]/)) {
      const food = raw.replace(/\s+/g, ' ').trim().slice(0, MAX.food);
      if (!food || seen.has(key(food))) continue;
      seen.add(key(food)); list.push(food);
    }
    return list.slice(0, MAX.foods);
  }
  const valid = x => Boolean(x && typeof x.id === 'string' && minute(x.at) !== null && Array.isArray(x.foods) && x.foods.length && x.foods.every(f => typeof f === 'string' && f));
  // When each ingredient was first eaten, the latest discovery first.
  function firsts(list) {
    const found = new Map();
    for (const x of list.filter(valid).sort((a, b) => minute(a.at) - minute(b.at))) for (const food of x.foods) if (!found.has(key(food))) found.set(key(food), {food, at: x.at, id: x.id, times: 0});
    for (const x of list.filter(valid)) for (const food of new Set(x.foods.map(key))) found.get(food).times++;
    return [...found.values()].sort((a, b) => minute(b.at) - minute(a.at));
  }
  function check({foods, at}, now) {
    if (!foodsOf(foods).length) return '먹은 것을 적어 주세요.';
    if (minute(at) === null) return '시각을 확인해 주세요.';
    return minute(at) > minute(now) + FUTURE_MINUTES ? '지금보다 늦은 시각은 기록할 수 없어요.' : '';
  }
  const api = {foodsOf, firsts, check};
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  const blank = () => ({foods: '', amount: '', mood: '', at: '', memo: '', status: ''});
  const H = SomhouseFeatures, ui = blank();
  const entries = () => H.items('solids').filter(valid).sort((a, b) => minute(b.at) - minute(a.at));
  const short = v => v.slice(5).replace('-', '/').replace('T', ' ');
  const line = x => `${x.foods.join(', ')}${x.amount ? ` · ${x.amount}` : ''}${x.mood ? ` · ${x.mood}` : ''}`;
  const timeline = () => entries().map(x => ({date: x.at, page: 'solids', text: `🥣 ${line(x)}`}));
  function homeCard() {
    const list = entries(), now = minute(Somhouse.localDateTime()), last = list.find(x => minute(x.at) <= now);
    if (shared?.readOnly || !last || now - minute(last.at) > 2 * 1440) return '';
    const fresh = firsts(list).filter(x => now - minute(x.at) <= NEW_DAYS * 1440 && minute(x.at) <= now);
    return `<section class="card solids-card" aria-label="이유식"><h2>🥣 마지막 이유식</h2><p><b>${esc(short(last.at))}</b> · ${esc(line(last))}</p>${fresh.length ? `<p class="caption">최근 ${NEW_DAYS}일 안에 처음 먹은 재료: ${fresh.map(x => `<b>${esc(x.food)}</b> (${esc(short(x.at).slice(0, 5))})`).join(', ')}</p>` : ''}<div class="actions"><button type="button" class="secondary small" data-page="solids">이유식 기록</button></div></section>`;
  }
  function pageView() {
    const list = entries(), found = firsts(list), now = Somhouse.localDateTime(), at = ui.at || now;
    const form = shared.readOnly ? '' : `<section class="card feature-form" aria-label="이유식 기록"><h2>새 기록</h2><label class="field">먹은 것 (쉼표로 나눠 적기)<input id="solids-foods" data-solids="foods" maxlength="200" value="${esc(ui.foods)}" placeholder="예: 쌀미음, 소고기"></label>${found.length ? `<div class="quick">${found.slice(0, 8).map(x => `<button type="button" class="secondary small" data-solids-add="${esc(x.food)}">＋ ${esc(x.food)}</button>`).join('')}</div>` : ''}<label class="field">양 (선택)<input id="solids-amount" data-solids="amount" maxlength="${MAX.amount}" value="${esc(ui.amount)}" placeholder="예: 50g, 세 숟갈"></label><div class="quick" role="group" aria-label="얼마나 잘 먹었나요">${MOODS.map(m => `<button type="button" class="${ui.mood === m ? '' : 'secondary '}small" data-solids-mood="${m}" aria-pressed="${ui.mood === m}">${m}</button>`).join('')}</div><label class="field">시각<input id="solids-at" data-solids="at" type="datetime-local" value="${esc(at)}"></label><label class="field">메모 (선택)<textarea id="solids-memo" data-solids="memo" maxlength="${MAX.memo}" placeholder="먹고 난 뒤 본 것을 그대로 적어 주세요">${esc(ui.memo)}</textarea></label><div class="actions"><button type="button" data-solids-save="1">기록</button></div>${ui.status ? `<p class="caption" role="status">${esc(ui.status)}</p>` : ''}<p class="caption">먹은 뒤 걱정되는 모습이 있으면 소아과에 물어보세요. 솜하우스는 알레르기나 건강 상태를 판단하지 않아요.</p></section>`;
    const rows = list.slice(0, 60).map(x => {
      const fresh = found.filter(y => y.id === x.id).map(y => y.food);
      return `<div class="item"><strong>🥣 ${esc(x.foods.join(', '))}</strong>${fresh.length ? ` <span class="badge">처음: ${esc(fresh.join(', '))}</span>` : ''}<p>${esc(x.at.replace('T', ' '))}${x.amount ? ` · ${esc(x.amount)}` : ''}${x.mood ? ` · ${esc(x.mood)}` : ''}${x.by ? ` · ${esc(shortName(x.by))}` : ''}${x.memo ? `<br>${esc(x.memo)}` : ''}</p>${shared.readOnly ? '' : `<div class="actions"><button type="button" class="secondary small" data-solids-again="${esc(x.id)}">이대로 다시</button><button type="button" class="plain small" data-solids-remove="${esc(x.id)}">지우기</button></div>`}</div>`;
    }).join('');
    const tried = found.length ? `<section class="card"><ul class="report-list">${found.map(x => `<li><b>${esc(x.food)}</b> <span class="caption">처음 ${esc(x.at.slice(0, 10))} · ${x.times}번</span></li>`).join('')}</ul></section>` : '<div class="card empty">아직 기록이 없어요.</div>';
    return `<h1>이유식</h1>${form}<h2 class="section-head">기록</h2>${rows || '<div class="card empty">아직 기록이 없어요.</div>'}<h2 class="section-head">먹어 본 재료 ${found.length}가지</h2>${tried}<button class="plain" data-page="home">← 홈으로</button>`;
  }
  async function save() {
    const now = Somhouse.localDateTime(), at = (ui.at || now).slice(0, 16), problem = check({foods: ui.foods, at}, now);
    if (problem) { ui.status = problem; render(); return; }
    const known = new Set(firsts(entries()).map(x => key(x.food))), foods = foodsOf(ui.foods);
    const item = {id: newId(), at, foods, ...(ui.amount.trim() ? {amount: ui.amount.trim()} : {}), ...(ui.mood ? {mood: ui.mood} : {}), ...(ui.memo.trim() ? {memo: ui.memo.trim()} : {}), by: H.signature()};
    if (!await H.save('solids', item)) return;
    const fresh = foods.filter(f => !known.has(key(f)));
    Object.assign(ui, blank(), {status: `기록했어요.${fresh.length ? ` 처음 먹은 재료: ${fresh.join(', ')}` : ''}`});
    render();
  }
  if (typeof document.addEventListener === 'function') document.addEventListener('input', event => {
    const field = event.target?.dataset?.solids;
    if (['foods', 'amount', 'at', 'memo'].includes(field)) ui[field] = String(event.target.value || '').slice(0, 200);
  });
  H.register({
    id: 'solids',
    init() { H.style('solids', '.solids-card{min-height:0;margin-bottom:14px}.solids-card h2{margin:0 0 4px;font-size:17px}'); },
    slots: {home: homeCard},
    entry: {label: '🥣 이유식', page: 'solids'},
    timeline,
    pages: {solids: {title: '이유식', view: pageView}},
    reset() { Object.assign(ui, blank()); },
    async click(button) {
      const d = button.dataset || {};
      if (d.solidsMood) { ui.mood = ui.mood === d.solidsMood ? '' : d.solidsMood; render(); return true; }
      if (d.solidsAdd) { ui.foods = foodsOf(`${ui.foods},${d.solidsAdd}`).join(', '); render(); return true; }
      if (d.solidsSave) { await save(); return true; }
      if (d.solidsAgain) {
        const x = entries().find(y => y.id === d.solidsAgain);
        // Copied with the time set to now; the person changes what differs and presses save.
        if (x) { Object.assign(ui, blank(), {foods: x.foods.join(', '), amount: x.amount || '', status: '지난 기록을 옮겨 적었어요. 시각을 확인하고 ‘기록’을 눌러 주세요.'}); render(); document.querySelector('#solids-foods')?.scrollIntoView?.({block: 'center', behavior: 'smooth'}); }
        return true;
      }
      if (d.solidsRemove) { if (confirm('이 이유식 기록을 지울까요?') && await H.remove('solids', d.solidsRemove)) render(); return true; }
      return false;
    },
  });
})(typeof window !== 'undefined' ? window : this);
