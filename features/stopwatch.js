/* Hold a home button for 0.6 s (or tap '⏱ 재기') to time sleep, play, tummy time or a feeding.
   The running stopwatch is kept in the family settings (settings.stopwatch) so every phone shows it and any can finish it.
   Finishing saves the same record a tap would: a sleep, a feeding or an activity, now with how long it took. */
(function () {
  'use strict';
  const host = window.SomhouseFeatures, ID = 'stopwatch', HOLD = 600;
  const KINDS = {sleep: {icon: '😴', name: '수면'}, play: {icon: '🧸', name: '놀이'}, tummy: {icon: '🐢', name: '터미타임'}, other: {icon: '✨', name: '기타 활동'}, feeding: {icon: '🍼', name: '수유'}};
  const ACTIVITY = {play: '놀이', tummy: '터미타임', other: '기타'};
  // The buttons home already has take a long press; a short tap still does what it always did.
  const PRESSABLE = '[data-activity],[data-sleep-start],[data-add="feeding"]';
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
    if (d.activity) return Object.keys(ACTIVITY).find(kind => ACTIVITY[kind] === d.activity) || '';
    if (d.sleepStart) return 'sleep';
    return d.add === 'feeding' ? 'feeding' : '';
  }
  const on = () => typeof shared !== 'undefined' && Boolean(shared?.token) && host.allowed(ID, shared.family);
  const ready = () => on() && !shared.readOnly && mode === 'shared' && sharedReady && !busy && page === 'home';

  // Long press: a timer from pointerdown; lifting, scrolling or moving the finger away cancels it.
  let hold = null, swallowUntil = 0;
  function cancelHold() { if (hold) { clearTimeout(hold.timer); hold = null; } }
  // However long the finger stays down, the click to ignore comes just after it lifts.
  function lift() { cancelHold(); if (swallowUntil === Infinity) swallowUntil = Date.now() + 1000; }
  function down(event) {
    cancelHold();
    swallowUntil = 0;
    if (event.button > 0) return;
    const button = event.target?.closest?.(PRESSABLE), kind = button && kindOf(button);
    if (!kind || !ready() || running()) return;
    hold = {x: event.clientX || 0, y: event.clientY || 0, timer: setTimeout(() => {
      hold = null;
      // The finger lifting after a long press may still send a click; that click must not also save at once.
      swallowUntil = Infinity;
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
    if (await call({action: 'start', kind, by: host.signature(), child: pickedChild()})) {
      message(`${label(kind)} 시간을 재기 시작했어요. 가족의 다른 휴대폰에서도 보이고 거기서 끝낼 수 있어요.`);
      render();
    }
  }
  const stop = s => call({action: 'stop', id: s.id});

  async function finish() {
    const s = running();
    if (!s) return;
    // Another phone may have finished or undone it since this one last looked; do not write that record again.
    await refreshShared(true);
    if (running()?.id !== s.id) { message('이미 다른 휴대폰에서 끝냈거나 취소했어요.'); render(); return; }
    const from = s.start.slice(0, 16), end = Somhouse.localDateTime(), span = `${from.slice(11)}~${end.slice(11)}`;
    // The record id comes from the stopwatch, so a second phone finishing at the same moment overwrites, not duplicates.
    const id = 'sw-' + s.id, minutes = Math.max(1, Math.round(elapsed(s) / 60));
    if (s.kind === 'sleep' && end <= from) { alert('잠든 지 1분이 지난 뒤에 끝내 주세요.'); return; }
    const hour = Number(from.slice(11, 13));
    const record = s.kind === 'sleep'
      ? {id, type: 'sleep', date: from, end, category: hour >= 7 && hour < 19 ? '낮잠' : '밤잠', memo: '스톱워치'}
      : ACTIVITY[s.kind]
      // An activity shorter than a minute still counts as one; its end has to come after its start.
      ? {id, type: 'activity', date: from, end: end > from ? end : Somhouse.localDateTime(new Date(at(from) + 60000)), category: ACTIVITY[s.kind], memo: '스톱워치'}
      : {id, type: 'feeding', date: from, category: '모유', amount: `${minutes}분`, memo: `스톱워치 ${span}`};
    // It belongs to the baby it was started for, whoever this phone shows now.
    if (children().length > 1) record.child = children().includes(s.child) ? s.child : children()[0];
    const asleep = record.type === 'feeding' ? openSleep(record.date, true, sameBaby(record)) : null;
    if (!await changeItem('records', record)) return;
    const woke = asleep && data.records.find(r => r.id === asleep.id && r.end);
    await stop(s);
    render();
    const took = record.end ? Somhouse.sleepMinutes(record) : minutes, until = (record.end || end).slice(11);
    showToast(`${label(s.kind)} ${Somhouse.duration(took)} 저장했어요 (${from.slice(11)}~${until})${woke ? ` · ${woke.category} 끝냄` : ''}`, undoActions(record, woke));
  }
  async function cancel() {
    const s = running();
    if (!s || !confirm(`${KINDS[s.kind].name} 시간 재기를 기록 없이 취소할까요?`)) return;
    if (await stop(s)) { message('시간 재기를 취소했어요.'); render(); }
  }

  const startButton = (kind, text = '재기') => `<button type="button" class="plain small" data-sw-start="${kind}" aria-label="${KINDS[kind].name} 시간 재기">⏱ ${text}</button>`;
  function runningBox() {
    const s = running();
    if (!s) return '';
    const actions = shared.readOnly ? '' : '<div class="tile-actions"><button type="button" class="small" data-sw-stop="finish">끝내기</button><button type="button" class="plain small" data-sw-stop="cancel">취소</button></div>';
    return `<section class="timer-box sw-box" aria-label="재는 중인 시간"><p class="timer-head">${children().length > 1 && children().includes(s.child) ? esc(s.child) + ' ' : ''}${label(s.kind)} 재는 중 <b data-sw-clock>${watch(elapsed(s))}</b></p>`
      + `<p class="caption">${esc(s.start.slice(11, 16))} 시작${s.by ? ` · ${esc(shortName(s.by))}` : ''}</p>${actions}</section>`;
  }

  host.register({
    id: ID,
    init() {
      host.style(ID, '.sleep-toggle,[data-add="feeding"],[data-activity]{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}'
        + '.sw-box{margin:0 0 14px}');
      document.addEventListener('pointerdown', down, {passive: true});
      document.addEventListener('pointermove', move, {passive: true});
      document.addEventListener('pointerup', lift);
      document.addEventListener('pointercancel', lift);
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
      'feeding-tile': () => (running() || timerState() ? '' : `<div class="tile-actions">${startButton('feeding')}</div>`),
      'sleep-tile': () => (running() || openSleep(Somhouse.localDateTime(), true, babyRecords()) ? '' : `<div class="tile-actions">${startButton('sleep')}</div>`),
      'activity-tile': () => (running() ? '' : `<div class="tile-actions">${startButton('tummy', '터미타임 재기')}${startButton('play', '놀이 재기')}</div><p class="caption">버튼을 길게 눌러도 시간을 재요. 수면 시작·수유 기록도 똑같아요.</p>`),
    },
    async click(button) {
      const d = button.dataset || {};
      if (Date.now() < swallowUntil && kindOf(button)) { swallowUntil = 0; return true; }
      if (Object.hasOwn(KINDS, d.swStart || '')) { await start(d.swStart); return true; }
      if (d.swStop === 'finish') { await finish(); return true; }
      if (d.swStop === 'cancel') { await cancel(); return true; }
      return false;
    },
    reset() { cancelHold(); swallowUntil = 0; },
  });
})();
