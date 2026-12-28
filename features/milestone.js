/* 처음 해낸 날: firsts (뒤집기, 첫 걸음 …) and the day they happened. Saved as family records of type 'milestone'
   and edited with the app's own record form. Only the record and its day are shown; no age norms, on purpose. */
(function () {
  'use strict';
  const host = SomhouseFeatures;
  const COMMON = ['첫 미소', '뒤집기', '혼자 앉기', '기어가기', '첫 걸음', '첫 이'];
  const ui = {profile: false};

  const firsts = () => babyRecords().filter(x => x.type === 'milestone')
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  // Counted the Korean way, the birth day being day 1 (so 백일 lands on day 100).
  function dayOfLife(birth, day) {
    const age = birth ? host.ageOn(birth, day) : null;
    return age ? age.days + 1 : null;
  }

  function view() {
    const list = firsts(), readOnly = Boolean(shared?.readOnly), who = pickedChild(), profiles = host.profiles(), birth = (who ? profiles.find(x => x.name === who) : profiles[0])?.birth || '';
    const chips = COMMON.map(name => {
      const saved = list.find(x => x.title === name);
      return saved
        ? `<button type="button" class="plain" data-action="edit" data-key="records" data-id="${esc(saved.id)}" aria-label="${esc(name)} 기록 열기">✓ ${esc(name)}</button>`
        : `<button type="button" class="secondary" data-milestone-pick="${esc(name)}">${esc(name)}</button>`;
    }).join('');
    const pick = readOnly ? '' : `<section class="card" aria-label="처음 해낸 일 고르기"><h2>무엇을 처음 했나요?</h2><p class="caption">이름을 누르고 날짜만 고르면 돼요. ✓는 이미 기록한 일이에요.</p><div class="quick">${chips}<button type="button" class="secondary" data-milestone-pick="">✏️ 직접 적기</button></div></section>`;
    const profile = readOnly ? '' : host.profiles().length || ui.profile
      ? host.profileCard('태어난 날을 넣으면 생후 며칠째인지 함께 보여 드려요.')
      : '<p class="caption">태어난 날을 넣으면 생후 며칠째인지 함께 보여 드려요. <button type="button" class="plain small" data-milestone="profile">태어난 날 넣기</button></p>';
    const rows = list.map(x => {
      const n = dayOfLife(birth, x.date);
      const body = `<strong>🌟 ${esc(x.title)}</strong><p>${esc(x.date)}${n ? ` · 생후 ${n}일째` : ''}${x.memo ? '<br>' + esc(x.memo) : ''}</p>`;
      // No aria-label: the card's own words are what a screen reader should read.
      return readOnly ? `<div class="item">${body}</div>`
        : `<div class="item tappable" data-action="edit" data-key="records" data-id="${esc(x.id)}" role="button" tabindex="0">${body}</div>`;
    }).join('');
    const intro = readOnly ? '처음 해낸 일과 그날을 모아 둬요.' : '처음 해낸 일과 그날을 모아 둬요. 기록을 누르면 날짜를 고치거나 지울 수 있어요.';
    const empty = readOnly ? '아직 기록이 없어요.' : '아직 기록이 없어요. 위에서 이름을 눌러 시작해 보세요.';
    return `<h1>처음 해낸 날</h1><p>${intro}</p>${childBar()}${pick}${profile}`
      + `<div class="heading"><h2>기록 ${list.length}개</h2></div>${rows || `<div class="card empty">${empty}</div>`}`
      + '<button type="button" class="plain" data-page="home">← 홈으로</button>';
  }

  host.register({
    id: 'milestone',
    entry: {label: '🌟 처음 해낸 날', page: 'milestone'},
    pages: {milestone: {title: '처음 해낸 날', view}},
    click(button) {
      const d = button.dataset || {};
      if (d.milestonePick !== undefined) { openForm('milestone', null, d.milestonePick ? {title: d.milestonePick} : {}); return true; }
      if (d.milestone === 'profile') { ui.profile = true; render(); return true; }
      return false;
    },
    reset() { ui.profile = false; },
  });
})();
