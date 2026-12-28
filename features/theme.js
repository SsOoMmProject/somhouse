/* Dark screen: each phone picks light, dark or the phone's own setting.
   The choice stays in this phone's localStorage only; it is never sent to the server or the family.
   index.html paints the saved choice before the first frame; keep KEY and COLORS in step with it. */
(function (root) {
  'use strict';
  const host = root.SomhouseFeatures;
  if (!host) return;
  const KEY = 'somhouse-theme-v1', QUERY = '(prefers-color-scheme: dark)';
  const CHOICES = [['light', '☀️ 밝게'], ['dark', '🌙 어둡게'], ['system', '📱 휴대폰 설정 따라가기']];
  const COLORS = {light: '#f8f5ef', dark: '#1c201e'};
  const valid = value => CHOICES.some(([id]) => id === value);

  function choice() {
    try { const value = root.localStorage.getItem(KEY); return valid(value) ? value : 'system'; } catch { return 'system'; }
  }
  function media() { try { return typeof root.matchMedia === 'function' ? root.matchMedia(QUERY) : null; } catch { return null; } }
  const phoneDark = () => Boolean(media()?.matches);
  const shown = () => { const value = choice(); return value === 'system' ? (phoneDark() ? 'dark' : 'light') : value; };

  function apply() {
    const doc = root.document, element = doc?.documentElement, mode = shown();
    if (element?.dataset) { if (mode === 'dark') element.dataset.theme = 'dark'; else delete element.dataset.theme; }
    const meta = doc?.querySelector?.('meta[name="theme-color"]');
    if (meta) meta.content = COLORS[mode];
    return mode;
  }
  function pick(value) {
    if (!valid(value)) return false;
    // Device-only: a full or blocked storage still changes this screen until the app closes.
    try { root.localStorage.setItem(KEY, value); } catch {}
    apply();
    return true;
  }
  const onSettings = () => typeof page !== 'undefined' && page === 'settings';
  function phoneChanged() {
    if (choice() !== 'system') return;
    apply();
    if (onSettings() && typeof render === 'function') render();
  }

  // The header has no room in app.js for feature buttons, so the entry is added once beside the account buttons.
  function headerButton() {
    const doc = root.document, box = doc?.querySelector?.('.account-actions');
    if (!box || typeof box.prepend !== 'function' || doc.querySelector?.('#open-settings')?.tagName) return;
    const button = doc.createElement('button');
    button.type = 'button';
    button.id = 'open-settings';
    button.className = 'plain';
    button.setAttribute('data-page', 'settings');
    button.setAttribute('aria-label', '설정');
    button.textContent = '⚙️ 설정';
    box.prepend(button);
  }

  function view() {
    const current = choice(), mode = shown();
    const buttons = CHOICES.map(([id, label]) => `<button type="button" class="${id === current ? '' : 'secondary'}" data-theme-pick="${esc(id)}" aria-pressed="${id === current}">${esc(label)}${id === current ? ' ✓' : ''}</button>`).join('');
    const now = current === 'system' ? `휴대폰이 ${mode === 'dark' ? '다크 모드라서 지금은 어두운' : '밝은 모드라서 지금은 밝은'} 화면이에요. 휴대폰 설정을 바꾸면 바로 따라 바뀌어요.` : `지금은 ${mode === 'dark' ? '어두운' : '밝은'} 화면이에요.`;
    return `<h1>설정</h1><section class="card theme-card" aria-labelledby="theme-title"><h2 id="theme-title">화면 밝기</h2>`
      + `<p class="caption">새벽에는 ‘어둡게’를 고르면 눈이 덜 부셔요. 이 휴대폰에만 저장되고, 가족의 다른 휴대폰은 바뀌지 않아요.</p>`
      + `<div class="theme-choices" role="group" aria-label="화면 밝기">${buttons}</div><p class="caption" role="status">${now}</p></section>`
      + `<button type="button" class="plain" data-page="home">← 홈으로</button>`;
  }

  function init() {
    // Saving the default tells index.html the feature is on, so the next launch paints dark before the first frame.
    try { if (!valid(root.localStorage.getItem(KEY))) root.localStorage.setItem(KEY, 'system'); } catch {}
    apply();
    const list = media();
    if (list?.addEventListener) list.addEventListener('change', phoneChanged);
    else list?.addListener?.(phoneChanged); // older iPhone Safari
    // Another tab of the app on this same phone.
    root.addEventListener?.('storage', event => { if (event?.key === KEY) apply(); });
    headerButton();
    host.style('theme', '.theme-choices{display:grid;gap:8px;margin:12px 0 4px}.theme-choices button{width:100%;justify-content:flex-start;min-height:52px}.theme-card{min-height:0;margin-bottom:14px}.theme-card h2{font-size:17px;margin:0 0 4px}');
  }

  host.register({
    id: 'theme',
    init,
    pages: {settings: {title: '설정', view}},
    click(button) {
      const value = button?.dataset?.themePick;
      if (!value) return false;
      if (pick(value) && typeof render === 'function') render();
      return true;
    },
  });
  // For tests and the settings page.
  host.theme = {KEY, CHOICES, COLORS, choice, shown, pick, apply};
})(typeof window !== 'undefined' ? window : this);
