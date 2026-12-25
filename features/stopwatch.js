/* Hold a home button for 0.6 s (or tap '⏱ 재기') to time sleep, play, tummy time or a feeding.
   The running stopwatch is kept in the family settings (settings.stopwatch) so every phone shows it and any can finish it.
   Sleep and feeding become main records; play and tummy time are this feature's own items, because a record type
   that older copies of app.js do not know would make those phones refuse every record. */
(function () {
  'use strict';
  const host = window.SomhouseFeatures, ID = 'stopwatch', HOLD = 600;
  const KINDS = {sleep: {icon: '😴', name: '수면'}, play: {icon: '🧸', name: '놀이'}, tummy: {icon: '🤸', name: '터미타임'}, feeding: {icon: '🍼', name: '수유'}};
  const OWN = ['play', 'tummy'];
  // The existing sleep-start and feeding buttons take a long press too; a short tap still does what it always did.
  const PRESSABLE = '[data-sw-kind],[data-sleep-start],[data-add="feeding"]';
  const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;

  const label = kind => `${KINDS[kind].icon} ${KINDS[kind].name}`;
  function running() {
    const s = typeof shared !== 'undefined' && shared ? shared.settings?.stopwatch : null;
    return s && typeof s === 'object' && Object.hasOwn(KINDS, s.kind) && typeof s.id === 'string' && STAMP.test(s.start || '') ? s : null;
  }
  function at(value) {
    const [day, time] = value.split('T'), [y, m, d] = day.split('-').map(Number), [h, mi, se] = time.split(':').map(Number);
    return new Date(y, m - 1, d, h, mi, se || 0).getTime();
  }
  // Phone and Mac clocks can differ a little; never show a negative time.
  const elapsed = s => Math.max(0, (Date.now() - at(s.start)) / 1000);
  function watch(seconds) {
    const all = Math.floor(seconds), h = Math.floor(all / 3600), m = Math.floor(all / 60) % 60, s = String(all % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  }
  function kindOf(button) {
    const d = button?.dataset || {};
    if (Object.hasOwn(KINDS, d.swKind || '')) return d.swKind;
    if (d.sleepStart) return 'sleep';
    return d.add === 'feeding' ? 'feeding' : '';
  }
  const on = () => typeof shared !== 'undefined' && Boolean(shared?.token) && host.allowed(ID, shared.family);
  const ready = () => on() && !shared.readOnly && mode === 'shared' && sharedReady && !busy && page === 'home';
  const items = () => host.items(ID).filter(x => x && OWN.includes(x.kind) && typeof x.id === 'string' && STAMP.test(x.start || ''));

  // Long press: a timer from pointerdown; lifting, scrolling or moving the finger away cancels it.
  let hold = null, swallowUntil = 0;
  function cancelHold() { if (hold) { clearTimeout(hold.timer); hold = null; } }
  function down(event) {
    cancelHold();
    if (event.button > 0) return;
    const button = event.target?.closest?.(PRESSABLE), kind = button && kindOf(button);
    if (!kind || !ready() || running()) return;
    hold = {x: event.clientX || 0, y: event.clientY || 0, timer: setTimeout(() => {
      hold = null;
      // The finger lifting after a long press may still send a click; that click must not also save at once.
      swallowUntil = Date.now() + 1500;
      try { if (typeof navigator !== 'undefined') navigator.vibrate?.(30); } catch {}
      start(kind);
    }, HOLD)};
  }
  function move(event) {
    if (hold && Math.hypot((event.clientX ?? hold.x) - hold.x, (event.clientY ?? hold.y) - hold.y) > 10) cancelHold();
  }

  async function call(body) {
    return sharedChange(async () => {
      const token = shared.token, result = await shared.request('/api/stopwatch', 'POST', body);
      if (token === shared.token && result.settings) shared.settings = result.settings;
      return result.data;
    });
  }
  async function start(kind) {
    if (!Object.hasOwn(KINDS, kind)) return;
    if (running()) { message('이미 재고 있는 시간이 있어요. 먼저 끝내거나 취소해 주세요.'); return; }
    if (await call({action: 'start', kind, by: host.signature()})) {
      message(`${label(kind)} 시간을 재기 시작했어요. 가족의 다른 휴대폰에서도 보이고 거기서 끝낼 수 있어요.`);
      render();
    }
  }
  const stop = s => call({action: 'stop', id: s.id});
  const undoOwn = item => [{label: '되돌리기', run: async () => { if (await host.remove(ID, item.id)) { message('되돌렸어요.'); render(); } }}];

  async function finish() {
    const s = running();
    if (!s) return;
    const from = s.start.slice(0, 16), end = Somhouse.localDateTime(), span = `${from.slice(11)}~${end.slice(11)}`;
    // The record id comes from the stopwatch, so a second phone finishing at the same moment overwrites, not duplicates.
    const id = 'sw-' + s.id, minutes = Math.max(1, Math.round(elapsed(s) / 60));
    if (OWN.includes(s.kind)) {
      const item = {id, kind: s.kind, start: from, end, minutes, by: s.by || ''};
      if (!await host.save(ID, item)) return;
      await stop(s);
      render();
      showToast(`${label(s.kind)} ${Somhouse.duration(minutes)} 저장했어요 (${span})`, undoOwn(item));
      return;
    }
    if (s.kind === 'sleep' && end <= from) { alert('잠든 지 1분이 지난 뒤에 끝내 주세요.'); return; }
    const hour = Number(from.slice(11, 13));
    const record = s.kind === 'sleep'
      ? {id, type: 'sleep', date: from, end, category: hour >= 7 && hour < 19 ? '낮잠' : '밤잠', memo: '스톱워치'}
      : {id, type: 'feeding', date: from, category: '모유', amount: `${minutes}분`, memo: `스톱워치 ${span}`};
    const asleep = record.type === 'feeding' ? openSleep(record.date) : null;
    if (!await changeItem('records', record)) return;
    const woke = asleep && data.records.find(r => r.id === asleep.id && r.end);
    await stop(s);
    render();
    const took = record.type === 'sleep' ? Somhouse.sleepMinutes(record) : minutes;
    showToast(`${label(s.kind)} ${Somhouse.duration(took)} 저장했어요 (${span})${woke ? ` · ${woke.category} 끝냄` : ''}`, undoActions(record, woke));
  }
  async function cancel() {
    const s = running();
    if (!s || !confirm(`${KINDS[s.kind].name} 시간 재기를 기록 없이 취소할까요?`)) return;
    if (await stop(s)) { message('시간 재기를 취소했어요.'); render(); }
  }
  async function quick(kind) {
    const now = Somhouse.localDateTime(), item = {id: newId(), kind, start: now, end: '', by: host.signature()};
    if (await host.save(ID, item)) { render(); showToast(`${now.slice(11)} ${label(kind)} 저장했어요`, undoOwn(item)); }
  }

  const startButton = kind => `<button type="button" class="plain small" data-sw-start="${kind}" aria-label="${KINDS[kind].name} 시간 재기">⏱ 재기</button>`;
  function runningBox() {
    const s = running();
    if (!s) return '';
    const actions = shared.readOnly ? '' : '<div class="tile-actions"><button type="button" class="small" data-sw-stop="finish">끝내기</button><button type="button" class="plain small" data-sw-stop="cancel">취소</button></div>';
    return `<section class="timer-box sw-box" aria-label="재는 중인 시간"><p class="timer-head">${label(s.kind)} 재는 중 <b data-sw-clock>${watch(elapsed(s))}</b></p>`
      + `<p class="caption">${esc(s.start.slice(11, 16))} 시작${s.by ? ` · ${esc(shortName(s.by))}` : ''}</p>${actions}</section>`;
  }
  function quickCells() {
    const free = !running();
    return `<section class="sw-quick" aria-label="놀이·터미타임"><div class="sw-cells">${OWN.map(kind => `<div class="sw-cell"><button type="button" class="secondary" data-sw-kind="${kind}" data-sw-save="${kind}">${label(kind)}</button>${free ? startButton(kind) : ''}</div>`).join('')}</div>`
      + '<p class="caption">짧게 누르면 지금 시각으로 저장, 길게 누르면 시간을 재요. 수면 시작·수유 기록 버튼도 길게 누르면 재요.</p></section>';
  }
  function describe(x) {
    const minutes = Number.isFinite(x.minutes) && x.minutes > 0 ? ` ${Somhouse.duration(x.minutes)}` : '';
    return `${label(x.kind)}${minutes}${x.end ? ` (${x.start.slice(11)}~${String(x.end).slice(11)})` : ''}`;
  }
  function listPage() {
    const list = items().sort((a, b) => b.start.localeCompare(a.start));
    const rows = list.map(x => `<div class="item"><button type="button" class="plain small done-toggle" data-sw-remove="${esc(x.id)}">지우기</button><strong>${esc(describe(x))}</strong><p>${esc(x.start.replace('T', ' '))}${x.by ? ` · ${esc(shortName(x.by))}` : ''}</p></div>`).join('');
    return `<h1>🧸 놀이 · 🤸 터미타임</h1><p class="caption">홈에서 짧게 누르면 지금 시각으로, 길게 누르거나 ‘⏱ 재기’를 누르면 걸린 시간까지 남아요. 가족끼리 함께 봐요.</p>`
      + `${rows || '<div class="card empty">아직 기록이 없어요.</div>'}<button type="button" class="plain" data-page="home">← 홈으로</button>`;
  }

  host.register({
    id: ID,
    init() {
      host.style(ID, '.sleep-toggle,[data-add="feeding"],[data-sw-kind]{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}'
        + '.sw-quick{margin:0 0 14px}.sw-cells{display:grid;grid-template-columns:1fr 1fr;gap:8px}.sw-cell{display:flex;gap:6px;align-items:center}'
        + '.sw-cell>button:first-child{flex:1}.sw-quick .caption{margin:6px 0 0}.sw-box{margin:0 0 14px}');
      document.addEventListener('pointerdown', down, {passive: true});
      document.addEventListener('pointermove', move, {passive: true});
      document.addEventListener('pointerup', cancelHold);
      document.addEventListener('pointercancel', cancelHold);
      // Stops the phone's long-press menu from opening over the button.
      document.addEventListener('contextmenu', event => { if (on() && page === 'home' && event.target?.closest?.(PRESSABLE)) event.preventDefault?.(); });
      // The running time ticks every second without redrawing the page.
      setInterval(() => {
        const s = page === 'home' && running(), clock = s && document.querySelector('[data-sw-clock]');
        if (clock) clock.textContent = watch(elapsed(s));
      }, 1000);
    },
    stamp: () => running(),
    slots: {
      alert: runningBox,
      quick: quickCells,
      'feeding-tile': () => (running() || timerState() ? '' : `<div class="tile-actions">${startButton('feeding')}</div>`),
      'sleep-tile': () => (running() || openSleep() ? '' : `<div class="tile-actions">${startButton('sleep')}</div>`),
    },
    pages: {stopwatch: {title: '놀이·터미타임', view: listPage}},
    timeline: () => items().map(x => ({date: x.start, text: describe(x), page: 'stopwatch'})),
    async click(button) {
      const d = button.dataset || {};
      if (Date.now() < swallowUntil && kindOf(button)) { swallowUntil = 0; return true; }
      if (Object.hasOwn(KINDS, d.swStart || '')) { await start(d.swStart); return true; }
      if (OWN.includes(d.swSave)) { await quick(d.swSave); return true; }
      if (d.swStop === 'finish') { await finish(); return true; }
      if (d.swStop === 'cancel') { await cancel(); return true; }
      if (d.swRemove) {
        const item = items().find(x => x.id === d.swRemove);
        if (item && confirm(`${describe(item)} 기록을 지울까요?`) && await host.remove(ID, item.id)) { message('지웠어요.'); render(); }
        return true;
      }
      return false;
    },
    reset() { cancelHold(); swallowUntil = 0; },
  });
})();
