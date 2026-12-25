'use strict';
/* The family's own one-tap buttons: made once, on everyone's home screen. A tap records it now, with the usual undo.
   Until the family makes one, the buttons for recent feedings stay as they are. */
(function (root) {
  const MAX = 8, AMOUNT_MAX = 20;
  const KINDS = {feeding: ['분유', '모유', '혼합'], diaper: ['소변', '대변', '둘 다']}, UNIT = {분유: 'ml', 혼합: 'ml'};
  // "120" for formula means ml; for breast milk it could be minutes or ml, so the unit has to be written.
  function cleanAmount(category, amount) {
    const text = String(amount ?? '').trim().slice(0, AMOUNT_MAX), plain = /^\d+(?:\.\d+)?$/.test(text);
    if (!text || (plain && !(Number(text) > 0))) return '';
    if (plain) return UNIT[category] ? text + UNIT[category] : '';
    return /^\d+(?:\.\d+)?\s*(?:ml|분)$/i.test(text) ? text.replace(/\s+/g, '').toLowerCase() : '';
  }
  // A stored button, or null when it is not one this version can record.
  function buttonOf(x) {
    if (!x || typeof x.id !== 'string' || !Object.hasOwn(KINDS, x.type) || !KINDS[x.type].includes(x.category)) return null;
    if (x.type === 'feeding' && !cleanAmount(x.category, x.amount)) return null;
    return {id: x.id, type: x.type, category: x.category, ...(x.type === 'feeding' ? {amount: cleanAmount(x.category, x.amount)} : {}), order: Number(x.order) || 0};
  }
  const sorted = list => list.map(buttonOf).filter(Boolean).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)).slice(0, MAX);
  const same = (a, b) => a.type === b.type && a.category === b.category && (a.amount || '') === (b.amount || '');
  const api = {MAX, cleanAmount, buttonOf, sorted, same};
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  const H = SomhouseFeatures, ui = {open: false, type: 'feeding', category: '분유', amount: '', status: ''};
  const buttons = () => sorted(H.items('quickshare'));
  const icon = x => (x.type === 'diaper' ? diaperIcons[x.category] || '🧷' : icons[x.category] || '🍼');
  const label = x => `${icon(x)} ${x.type === 'diaper' ? `기저귀 ${x.category}` : `${x.category} ${x.amount}`}`;
  // What this family records most often and has no button for yet.
  function ideas(list) {
    return Somhouse.recentFeedings(data.records).map(x => buttonOf({id: 'idea', type: 'feeding', ...x})).filter(x => x && !list.some(y => same(x, y))).slice(0, 3);
  }
  function editor(list) {
    const rows = list.map((x, i) => `<div class="check-row qs-row"><p><strong>${esc(label(x))}</strong></p><div class="actions"><button type="button" class="plain small" data-qs-move="${esc(x.id)}:-1"${i ? '' : ' disabled'} aria-label="앞으로">◀</button><button type="button" class="plain small" data-qs-move="${esc(x.id)}:1"${i < list.length - 1 ? '' : ' disabled'} aria-label="뒤로">▶</button><button type="button" class="plain small" data-qs-remove="${esc(x.id)}">지우기</button></div></div>`).join('');
    const pick = (values, chosen, name) => `<div class="quick">${values.map(([v, text]) => `<button type="button" class="${v === chosen ? '' : 'secondary '}small" data-qs-${name}="${esc(v)}" aria-pressed="${v === chosen}">${esc(text)}</button>`).join('')}</div>`;
    const full = list.length >= MAX, more = ideas(list);
    const form = full ? `<p class="caption">버튼은 ${MAX}개까지 만들 수 있어요.</p>` : `${more.length ? `<p class="caption">자주 기록한 수유</p><div class="quick">${more.map(x => `<button type="button" class="secondary small" data-qs-idea="${esc(x.category)}:${esc(x.amount)}">＋ ${esc(label(x))}</button>`).join('')}</div>` : ''}<p class="caption">직접 만들기</p>${pick([['feeding', '🍼 수유'], ['diaper', '🧷 기저귀']], ui.type, 'type')}${pick(KINDS[ui.type].map(v => [v, v]), ui.category, 'category')}${ui.type === 'feeding' ? `<label class="field">양<input id="qs-amount" maxlength="${AMOUNT_MAX}" value="${esc(ui.amount)}" data-qs-amount="1" placeholder="${UNIT[ui.category] ? '예: 120' : '예: 15분 또는 80ml'}"${UNIT[ui.category] ? ' inputmode="decimal"' : ''}></label>` : ''}<div class="actions"><button type="button" data-qs-add="1">버튼 추가</button></div>`;
    return `<div class="feature-form">${rows}${form}${ui.status ? `<p class="caption" role="status">${esc(ui.status)}</p>` : ''}<p class="caption">만든 버튼은 가족 모두의 홈에 똑같이 나와요.</p><div class="actions"><button type="button" class="secondary" data-qs="close">다 됐어요</button></div></div>`;
  }
  function card() {
    if (shared?.readOnly) return '';
    const list = buttons();
    if (!ui.open && !list.length) return '<p class="caption qs-start"><button type="button" class="plain small" data-qs="open">⚡ 가족 빠른 버튼 만들기</button></p>';
    const taps = list.map(x => `<button type="button" class="secondary" data-qs-tap="${esc(x.id)}">${esc(label(x))}</button>`).join('');
    return `<section class="repeat quickshare" aria-label="가족 빠른 버튼"><h2>⚡ 가족 빠른 버튼 <span class="caption">누르면 지금 시각으로 바로 저장돼요</span>${ui.open ? '' : ' <button type="button" class="plain small" data-qs="open">편집</button>'}</h2>${ui.open ? editor(list) : `<div class="quick">${taps}</div>`}</section>`;
  }
  async function add(entry) {
    const list = buttons(), next = buttonOf({id: newId(), order: (list[list.length - 1]?.order || 0) + 1, ...entry});
    if (!next) ui.status = entry.type === 'feeding' ? (UNIT[entry.category] ? '양을 숫자로 적어 주세요.' : '‘15분’이나 ‘80ml’처럼 단위까지 적어 주세요.') : '종류를 골라 주세요.';
    else if (list.length >= MAX) ui.status = `버튼은 ${MAX}개까지 만들 수 있어요.`;
    else if (list.some(x => same(x, next))) ui.status = '이미 있는 버튼이에요.';
    else if (await H.save('quickshare', next)) { ui.amount = ''; ui.status = `‘${label(next)}’ 버튼을 만들었어요.`; }
    render();
  }
  if (typeof document.addEventListener === 'function') document.addEventListener('input', event => { if (event.target?.dataset?.qsAmount) ui.amount = String(event.target.value || '').slice(0, AMOUNT_MAX); });
  H.register({
    id: 'quickshare',
    init() { H.style('quickshare', '.quickshare{margin-bottom:14px}.qs-row{display:flex;align-items:center;justify-content:space-between;gap:8px}.qs-row .actions{margin:0}.qs-start{margin:0 0 10px}'); },
    slots: {quick: card},
    // Its own buttons replace the ones for recent feedings, so home does not show two rows of the same thing.
    replaces: what => what === 'repeat-feedings' && !shared?.readOnly && buttons().length > 0,
    reset() { Object.assign(ui, {open: false, type: 'feeding', category: '분유', amount: '', status: ''}); },
    async click(button) {
      const d = button.dataset || {};
      if (d.qsTap) {
        const x = buttons().find(y => y.id === d.qsTap);
        if (x) await quickSave({id: newId(), type: x.type, date: Somhouse.localDateTime(), category: x.category, ...(x.type === 'feeding' ? {amount: x.amount} : {}), memo: ''}, label(x));
        return true;
      }
      if (d.qs) { ui.open = d.qs === 'open'; ui.status = ''; render(); return true; }
      if (d.qsType && Object.hasOwn(KINDS, d.qsType)) { ui.type = d.qsType; ui.category = KINDS[d.qsType][0]; ui.status = ''; render(); return true; }
      if (d.qsCategory && KINDS[ui.type].includes(d.qsCategory)) { ui.category = d.qsCategory; ui.status = ''; render(); return true; }
      if (d.qsAdd) { await add({type: ui.type, category: ui.category, ...(ui.type === 'feeding' ? {amount: ui.amount} : {})}); return true; }
      if (d.qsIdea) { const [category, amount] = d.qsIdea.split(':'); await add({type: 'feeding', category, amount}); return true; }
      if (d.qsRemove) { if (await H.remove('quickshare', d.qsRemove)) { ui.status = '버튼을 지웠어요.'; render(); } return true; }
      if (d.qsMove) {
        const list = buttons(), [id, step] = d.qsMove.split(':'), at = list.findIndex(x => x.id === id), to = at + Number(step);
        if (at < 0 || !list[to]) return true;
        // Two buttons made at the same moment can share an order, so the whole row is numbered again where it differs.
        [list[at], list[to]] = [list[to], list[at]];
        for (const [i, x] of list.entries()) if (x.order !== i + 1 && !await H.save('quickshare', {...x, order: i + 1})) break;
        render();
        return true;
      }
      return false;
    },
  });
})(typeof window !== 'undefined' ? window : this);
