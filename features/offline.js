'use strict';
/* Recording never waits for the network. A save that cannot reach the server stays on this device and goes out by
   itself when the connection is back, in the order it was made (saves are repeatable, so a lost reply is harmless).
   If another phone changed the same record in the meantime, nothing is overwritten: both versions are shown and a
   person picks one.
   The screen also opens from the last copy of the family's records with no connection at all.
   Both are per signed-in account; the copy is removed at logout. Unsent saves stay until they are delivered. */
(function () {
  const H = SomhouseFeatures, QUEUE = 'somhouse-offline-queue-v1', COPY = 'somhouse-offline-copy-v1', COPY_AT = 'somhouse-offline-copy-at-v1';
  const FAST_MS = 3000, READ_MS = 1000, COPY_EVERY_MS = 15000, OPEN_SLEEP_MINUTES = 16 * 60;
  const on = () => Boolean(shared?.token) && !shared.readOnly && H.allowed('offline', shared.family);
  const read = key => { try { const value = JSON.parse(localStorage.getItem(key) || '{}'); return value && typeof value === 'object' ? value : {}; } catch { return {}; } };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
  function mine(key, change) {
    const all = read(key), account = aiAccount();
    if (change === undefined) return all[account];
    if (change === null) delete all[account]; else all[account] = change;
    if (Object.keys(all).length) return write(key, all);
    try { localStorage.removeItem(key); } catch {}
    return true;
  }
  const pending = () => { const list = mine(QUEUE); return Array.isArray(list) ? list : []; };
  const setPending = list => mine(QUEUE, list.length ? list : null);
  const waiting = () => pending().filter(x => !x.rejected && !x.conflict);
  const find = (all, kind, id) => all?.[kind]?.find(x => x.id === id) || null;
  // One record as text for comparing: field order and empty fields make no difference.
  const print = x => (x ? JSON.stringify(Object.keys(x).filter(k => x[k] !== '' && x[k] !== undefined).sort().map(k => [k, x[k]])) : '');
  // What the server last told this device, without the unsent changes laid on top.
  let server = null;

  // May an unsent change go out, given the server's record now? `base` is the record it was made from and `tried` are
  // versions this device already sent whose reply may have been lost; anything else came from someone else.
  function verdict(op, current) {
    const now = print(current), known = [print(op.base), ...(op.tried || [])];
    if (op.op === 'delete') return !current ? 'done' : known.includes(now) ? 'send' : 'conflict';
    if (current && now === print(op.item)) return 'done';
    if (!current) return op.base ? 'conflict' : 'send';
    return known.includes(now) ? 'send' : 'conflict';
  }

  // Same rule as sleep_wake.py: a feeding ends the latest open sleep that began at or before it, within 16 hours.
  function endSleep(list, at) {
    let found = -1;
    list.forEach((x, i) => {
      if (x.type !== 'sleep' || x.end || !x.date || x.date > at) return;
      if ((Somhouse.sleepMinutes({date: x.date, end: at}) ?? 0) > OPEN_SLEEP_MINUTES) return;
      if (found < 0 || x.date > list[found].date) found = i;
    });
    if (found < 0) return;
    const sleep = list[found], end = at > sleep.date ? at : Somhouse.localDateTime(new Date(new Date(sleep.date + ':00').getTime() + 60000));
    list[found] = {...sleep, end};
  }
  // The server's records with this device's unsent changes on top.
  function overlay(base) {
    const next = {records: [...base.records], schedule: [...base.schedule], shopping: [...base.shopping]};
    for (const op of waiting()) {
      const list = next[op.kind];
      if (!list) continue;
      const at = list.findIndex(x => x.id === op.id);
      if (op.op === 'delete') { if (at >= 0) list.splice(at, 1); continue; }
      if (at >= 0) list[at] = op.item; else list.push(op.item);
      if (op.kind === 'records' && op.item.type === 'feeding') endSleep(list, op.item.date);
    }
    return next;
  }
  async function send(op, timeoutMs) {
    const path = `/api/items/${op.kind}/${encodeURIComponent(op.id)}`;
    const result = await shared.attempt(path, op.op === 'delete' ? 'DELETE' : 'PUT', op.op === 'delete' ? undefined : op.item, shared.base, shared.token, timeoutMs);
    if (result.aliases) shared.aliases = result.aliases;
    return result.data;
  }
  // No answer, or a server that is struggling: try again later. Any other refusal will not change by retrying.
  const temporary = error => !error.status || error.status >= 500;
  let flushing = null;
  function flush() {
    if (flushing) return flushing;
    if (!waiting().length) return Promise.resolve();
    flushing = (async () => {
      let latest = null;
      for (let next = waiting()[0]; next; next = waiting()[0]) {
        const mark = change => setPending(pending().map(x => (x.key === next.key && x.at === next.at ? {...x, ...change} : x)));
        try {
          latest ||= await direct.load();
          const current = find(latest, next.kind, next.id), go = verdict(next, current);
          if (go === 'conflict') { mark({conflict: {now: current}}); continue; }
          if (go === 'send') {
            if (next.item) mark({tried: [...new Set([...(next.tried || []), print(next.item)])].slice(-5)});
            const after = await send(next, 30000), before = latest;
            // This send may itself change other records (a feeding ends the open sleep); that is not someone else's change.
            setPending(pending().map(x => {
              const was = find(before, x.kind, x.id), is = find(after, x.kind, x.id);
              return x.base && x.key !== next.key && print(was) === print(x.base) && print(is) !== print(was) ? {...x, base: is} : x;
            }));
            latest = after;
          }
          setPending(pending().filter(x => x.key !== next.key || x.at !== next.at));
        } catch (error) {
          if (temporary(error)) return;
          if (error.status === 401) throw error;
          mark({rejected: String(error.message || '').slice(0, 200) || '저장하지 못했어요.'});
        }
      }
      server = latest || server;
    })().finally(() => { flushing = null; });
    return flushing;
  }
  // A later change to the same item replaces the earlier one, keeping its place in line and what it was made from.
  let serial = 0;
  function enqueue(op, tried) {
    const list = pending(), key = `${op.kind}/${op.id}`, at = list.findIndex(x => x.key === key && !x.rejected && !x.conflict);
    const earlier = at >= 0 ? list[at] : {base: find(server || data, op.kind, op.id), tried: []};
    const entry = {...op, key, base: earlier.base || null, tried: [...(earlier.tried || []), ...tried].slice(-5), at: `${new Date().toISOString()}#${++serial}`};
    // Made and removed on this device without ever being sent: there is nothing to tell the server.
    if (op.op === 'delete' && !entry.base && !entry.tried.length) return setPending(list.filter((_, i) => i !== at));
    if (at >= 0) list[at] = entry; else list.push(entry);
    return setPending(list);
  }
  async function change(op, plain) {
    if (!on()) return plain();
    const tried = [];
    // A read that began before this save would bring back the records without it: give it a moment, else keep the save here,
    // where every read has it laid on top. With other saves already waiting, this one simply joins the line.
    const reading = refreshTask;
    let settled = !reading;
    if (reading) await Promise.race([Promise.resolve(reading).catch(() => {}).then(() => { settled = true; }), new Promise(resolve => setTimeout(resolve, READ_MS))]);
    if (settled && !waiting().length && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      try { server = await send(op, FAST_MS); return overlay(server); }
      catch (error) { if (!temporary(error)) throw error; if (op.item) tried.push(print(op.item)); }
    }
    if (!enqueue(op, tried)) throw Error('이 기기에 임시로 저장하지 못했어요. 브라우저 저장 공간을 확인해 주세요. 입력한 내용은 유지됩니다.');
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    setTimeout(() => message(`${offline ? '📴 오프라인이라' : '📶 연결이 느려서'} 이 기기에 먼저 저장했어요. 연결되면 자동으로 보내요. (대기 ${waiting().length}건)`), 0);
    return overlay(server || data);  // from the server's own copy, so a change taken back here disappears too
  }

  let copied = '', copiedAt = 0;
  function keepCopy(fresh) {
    const now = Date.now();
    if (now - copiedAt < COPY_EVERY_MS) return;
    copiedAt = now;
    mine(COPY_AT, now);
    const body = JSON.stringify([fresh, shared.settings]);
    if (body === copied) return;
    if (mine(COPY, {data: fresh, settings: shared.settings})) copied = body;
  }
  // The first load failed: open from the last copy, showing how old it is. The error still reaches the app's status line.
  function openCopy() {
    if (sharedReady) return;
    const copy = mine(COPY);
    if (!copy || !valid(copy.data)) return;
    server = copy.data;
    data = known(overlay(copy.data));
    if (copy.settings && Array.isArray(copy.settings.children)) shared.settings = copy.settings;
    const at = Number(mine(COPY_AT));
    lastSync = Number.isFinite(at) ? at : 0;
    sharedReady = true;
    render();
  }
  let registered = false;
  function registerWorker() {
    if (registered || typeof navigator === 'undefined' || !navigator.serviceWorker) return;
    registered = true;
    navigator.serviceWorker.register('sw.js').catch(() => { registered = false; });
  }
  function banner() {
    if (!on()) return '';
    const list = pending(), count = waiting().length, refused = list.filter(x => x.rejected), clashes = list.filter(x => x.conflict && !x.rejected);
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (!count && !refused.length && !clashes.length && !offline) return '';
    const label = x => x.op === 'delete' ? '삭제' : esc(x.item?.title || x.item?.amount || x.item?.category || x.item?.hospital || '기록');
    const when = lastSync ? ` · 화면은 ${esc(Somhouse.localDateTime(new Date(lastSync)).slice(5).replace('-', '/').replace('T', ' '))} 기준` : '';
    const head = offline || count
      ? `<p><strong>📴 ${offline ? '지금 오프라인이에요' : '서버에 연결되지 않았어요'}</strong>${when}${count ? `<br>이 기기에 저장한 기록 ${count}건은 연결되면 자동으로 보내요.` : '<br>기록하면 이 기기에 저장했다가 연결되면 보내요.'}</p>` : '';
    const rows = refused.map(x => `<div class="check-row"><p><strong>서버가 받지 않은 기록: ${label(x)}</strong><br><span class="caption">${esc(x.rejected)}</span></p><div class="actions"><button type="button" class="plain small" data-offline-drop="${esc(x.key)}">이 기록 버리기</button></div></div>`).join('');
    const version = (x, kind, gone) => (x ? `${desc(x, kind)} <span class="caption">${esc(String(x.date || '').replace('T', ' '))}</span>` : gone);
    const choices = clashes.map(x => `<div class="check-row"><p><strong>다른 휴대폰에서도 바뀐 기록이에요. 덮어쓰지 않았어요.</strong><br>이 휴대폰: ${version(x.item, x.kind, '삭제')}<br>지금 기록: ${version(x.conflict.now, x.kind, '삭제됨')}</p><div class="actions"><button type="button" class="secondary small" data-offline-mine="${esc(x.key)}">이 휴대폰 것으로 바꾸기</button><button type="button" class="plain small" data-offline-theirs="${esc(x.key)}">지금 기록 그대로 두기</button></div></div>`).join('');
    return `<section class="card checks-card offline-banner" role="status" aria-label="오프라인 상태">${head}${choices}${rows}</section>`;
  }

  let direct = null;
  H.register({
    id: 'offline',
    queues: true,
    init() {
      if (!shared) return;
      direct = {put: shared.put.bind(shared), remove: shared.remove.bind(shared), load: shared.load.bind(shared), clear: shared.clear.bind(shared)};
      shared.put = (kind, item) => change({op: 'put', kind, id: item.id, item}, () => direct.put(kind, item));
      shared.remove = (kind, id) => change({op: 'delete', kind, id}, () => direct.remove(kind, id));
      shared.load = async () => {
        if (!on()) return direct.load();
        await flush();
        try {
          const fresh = await direct.load();
          server = fresh;
          keepCopy(fresh);
          registerWorker();
          return overlay(fresh);
        } catch (error) {
          if (!error.status) openCopy();
          throw error;
        }
      };
      shared.clear = () => {
        if (shared.token) mine(COPY, null), mine(COPY_AT, null);
        copied = ''; copiedAt = 0; server = null;
        direct.clear();
      };
      if (typeof window.addEventListener === 'function') window.addEventListener('offline', () => { if (sharedReady && !editingScreen()) render(); });
      // A load that began before this file arrived did not go through the wrappers above.
      if (shared.token && mode === 'shared') Promise.resolve(refreshTask).catch(() => {}).then(() => refreshShared(true));
    },
    slots: {alert: banner, records: banner},
    mark(item, kind) {
      const op = on() ? pending().find(x => x.key === `${kind}/${item.id}`) : null;
      return op ? `<span class="badge warn">${op.conflict ? '확인 필요' : op.rejected ? '저장 안 됨' : '📴 전송 대기'}</span>` : '';
    },
    async click(button) {
      const {offlineDrop, offlineMine, offlineTheirs} = button.dataset || {};
      if (offlineDrop) {
        if (confirm('이 기록을 버릴까요? 다른 휴대폰에도 전달되지 않아요.')) { setPending(pending().filter(x => x.key !== offlineDrop || !x.rejected)); render(); }
        return true;
      }
      if (offlineTheirs) {
        if (confirm('지금 기록을 그대로 둘까요? 이 휴대폰에서 바꾼 내용은 버려요.')) { setPending(pending().filter(x => x.key !== offlineTheirs || !x.conflict)); render(); }
        return true;
      }
      if (!offlineMine) return false;
      // The person has seen the other version, so this change now starts from it. A newer change would ask again.
      setPending(pending().map(x => (x.key === offlineMine && x.conflict ? {...x, base: x.conflict.now, tried: [], conflict: undefined} : x)));
      render();
      await refreshShared(true);
      return true;
    },
  });
})();
