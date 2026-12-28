/* Authentication uses an explicit bearer token, independent of cross-site cookies. */
(function (root) {
  'use strict';
  const SESSION = 'somhouse-session-v1', SERVER = 'somhouse-server-url';
  function serverURL(value) {
    let url;
    try { url = new URL(value); } catch { throw Error('솜하우스 서버 주소를 확인할 수 없어요. 솜하우스를 원래 주소에서 다시 열어 주세요.'); }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) {
      throw Error('맥미니의 HTTPS 주소를 입력해 주세요. 로컬 시험은 http://127.0.0.1:8787을 사용할 수 있어요.');
    }
    return url.origin;
  }
  class Client {
    constructor() {
      this.base = ''; this.token = ''; this.username = ''; this.readOnly = false; this.sources = null; this.googleStatus = null; this.aliases = {}; this.calendarEvents = []; this.holidays = []; this.settings = {children: []}; this.family = {home: true, name: ''};
      const trial = root.SOMHOUSE_LOCAL_TRIAL === true;
      if (trial) {
        // Sign-in returns to this origin on the Mac. A preview cannot resume that browser session.
        if (location.hostname !== '127.0.0.1' || !location.origin?.startsWith('http://127.0.0.1:')) return;
        this.base = location.origin;
      } else {
        try {this.base = serverURL(root.SOMHOUSE_API_URL);} catch {}
        if (['localhost', '127.0.0.1'].includes(location.hostname)) this.base = 'http://127.0.0.1:8787';
        try { this.base = serverURL(localStorage.getItem(SERVER)); } catch {}
      }
      for (const name of ['localStorage', 'sessionStorage']) {
        try {
          const saved = JSON.parse(root[name].getItem(SESSION));
          if (!saved || typeof saved.token !== 'string' || !saved.token || typeof saved.username !== 'string') continue;
          if (trial && saved.base !== location.origin) continue;
          this.base = serverURL(saved.base); this.token = saved.token; this.username = saved.username; this.readOnly = saved.readOnly === true;
          // Sessions saved before families existed all belong to the original (home) family.
          if (saved.family && typeof saved.family.home === 'boolean') this.family = {home: saved.family.home, name: String(saved.family.name || '')};
          if (name === 'sessionStorage') this.remember();
          break;
        } catch {}
      }
    }
    // The public relay (Tailscale Funnel) sometimes takes 5-20 seconds to open a connection.
    // Requests that are safe to repeat get one more try; a POST (other than login) never repeats.
    async request(path, method = 'GET', body, base = this.base, token = this.token, timeoutMs = 30000) {
      const repeatable = method !== 'POST' || path === '/api/login';
      try {
        return await this.attempt(path, method, body, base, token, timeoutMs);
      } catch (error) {
        if (error.status || !repeatable) throw error;
        await new Promise(resolve => setTimeout(resolve, 1500));
        return this.attempt(path, method, body, base, token, timeoutMs);
      }
    }
    async attempt(path, method, body, base, token, timeoutMs) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const headers = {};
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        if (token) headers.Authorization = 'Bearer ' + token;
        const response = await fetch(base + path, {method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials:'omit', cache:'no-store', signal:controller.signal});
        const result = await response.json();
        if (!response.ok) {const error = Error(result.error || '요청을 완료하지 못했어요.');error.status=response.status;throw error;}
        return result;
      } catch (error) {
        if (error.status) throw error;
        if (controller.signal.aborted) throw Error('응답이 늦어지고 있어요. 잠시 후 다시 시도해 주세요. 입력한 내용은 유지됩니다.');
        throw Error('맥미니에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요. 입력한 내용은 유지됩니다.');
      } finally {clearTimeout(timeout);}
    }
    async login(base, username, password) {
      base = serverURL(base);
      this.adopt(base, await this.request('/api/login', 'POST', {username, password}, base, ''));
    }
    // Google sign-in returns here with a one-time code; trade it for the session token.
    async googleLogin(code) {
      const result = await this.request('/api/login/google', 'POST', {code}, this.base, '');
      this.adopt(this.base, result);
      return result.outcome || '';
    }
    // Ask the server for Google's address: 'login' (anyone) or 'connect' (signed-in family, renews the Google link).
    // A family invite code (from an invite link) rides along with a 'login' so the account joins that family.
    async googleStart(mode, returnTo, invite) {
      const body = invite ? {mode, returnTo, invite} : {mode, returnTo};
      return (await this.request('/api/google/start', 'POST', body, this.base, mode === 'connect' ? this.token : '')).url;
    }
    adopt(base, result) {
      this.base = base; this.token = result.token; this.username = result.username; this.readOnly = result.read_only === true; this.sources = null; this.googleStatus = null;
      this.family = result.family && typeof result.family.home === 'boolean' ? {home: result.family.home, name: String(result.family.name || '')} : {home: true, name: ''};
      try {localStorage.setItem(SERVER, base);} catch {}
      this.remember();
    }
    remember() {
      const saved = JSON.stringify({base: this.base, token: this.token, username: this.username, readOnly: this.readOnly, family: this.family});
      try {
        localStorage.setItem(SESSION, saved);
      } catch {
        try {sessionStorage.setItem(SESSION, saved);} catch {}
        return;
      }
      try {sessionStorage.removeItem(SESSION);} catch {}
    }
    clear() {
      const token = this.token;
      this.token = ''; this.username = ''; this.readOnly = false; this.sources = null; this.googleStatus = null; this.aliases = {}; this.calendarEvents = []; this.holidays = []; this.family = {home: true, name: ''};
      for (const name of ['localStorage', 'sessionStorage']) {
        try {
          const storage = root[name];
          if (JSON.parse(storage.getItem(SESSION))?.token === token) storage.removeItem(SESSION);
        } catch {}
      }
    }
    sessionEnded(event) {
      if (!this.token) return false;
      try {
        if (event.key === null) return event.storageArea === localStorage;
        return event.key === SESSION && event.newValue === null && JSON.parse(event.oldValue)?.token === this.token;
      } catch {return false;}
    }
    async logout() {
      let result;
      try {result=await this.request('/api/logout', 'POST', {});}
      catch (error) {if (error.status !== 401) throw error;}
      this.clear();
      return result;
    }
    async changePassword(currentPassword, newPassword) {
      await this.request('/api/password', 'POST', {currentPassword, newPassword});
    }
    async aiStatus() {return this.request('/api/ai');}
    async askAI(question, scope, provider) {
      return this.request('/api/ai', 'POST', {question, scope, provider}, this.base, this.token, 50000);
    }
    async load() {
      const token = this.token, result = await this.request('/api/data');
      if (token === this.token) {if (this.readOnly !== (result.read_only === true)) {this.readOnly = result.read_only === true; this.remember();} this.sources = result.sources || null; this.googleStatus = result.google_status || null; this.aliases = result.aliases || {}; this.calendarEvents = Array.isArray(result.calendar_events) ? result.calendar_events : []; this.holidays = Array.isArray(result.holidays) ? result.holidays : []; this.settings = result.settings && Array.isArray(result.settings.children) ? result.settings : {children: []};}
      return result.data;
    }
    async put(kind, item) {
      const token = this.token, result = await this.request('/api/items/' + kind + '/' + encodeURIComponent(item.id), 'PUT', item);
      if (token === this.token && result.aliases) this.aliases = result.aliases;
      return result.data;
    }
    async remove(kind, id) {return (await this.request('/api/items/' + kind + '/' + encodeURIComponent(id), 'DELETE')).data;}
    // Resolve one voice input that was not saved automatically: action 'save' (with kind/item) or 'dismiss'.
    async resolveReview(key, action, kind, item) {
      const token = this.token, result = await this.request('/api/review', 'POST', {key, action, kind, item});
      if (token === this.token) {this.sources = result.sources || null; this.googleStatus = result.google_status || null;}
      return result.data;
    }
    // Settle the kind of a feeding saved with confirm="category", or forget a remembered look-alike word.
    async confirm(body) {
      const token = this.token, result = await this.request('/api/confirm', 'POST', body);
      if (token === this.token) {
        this.aliases = result.aliases || {};
        if ('google_status' in result) {this.sources = result.sources || null; this.googleStatus = result.google_status || null;}
      }
      return result.data;
    }
    // Ask the server to write a web correction back to the original Calendar event (button only).
    async calendarWriteback(id) {
      const token = this.token, result = await this.request('/api/calendar-writeback', 'POST', {id});
      if (token === this.token) {this.sources = result.sources || null; this.googleStatus = result.google_status || null; this.aliases = result.aliases || {};}
      return result;
    }
    // Children's names for '누구 일정'; rename maps an old name to a new one so existing schedules follow.
    async saveSettings(children, rename) {
      const token = this.token, result = await this.request('/api/settings', 'PUT', {children, rename});
      if (token === this.token) this.settings = result.settings;
      return result;
    }
    // One line for the next caregiver; an empty text clears it.
    async handoff(text) {
      const token = this.token, result = await this.request('/api/handoff', 'POST', {text});
      if (token === this.token) this.settings = result.settings;
      return result;
    }
    // The shared direct-breastfeeding timer: start (with a side), switch, finish or cancel.
    // `child` (a picked baby) goes with it so the server saves the feeding for that baby in one step.
    async timer(action, side, child) {
      const body = side ? {action, side} : {action};
      if (child) body.child = child;
      const token = this.token, result = await this.request('/api/timer', 'POST', body);
      if (token === this.token) {this.settings = result.settings; if (result.aliases) this.aliases = result.aliases;}
      return result;
    }
    // Family management: who is in this family, pre-registered addresses and the invite link.
    async familyView() {return this.request('/api/family');}
    async familyChange(body) {return this.request('/api/family', 'POST', body);}
    async merge(data) {
      const token = this.token, result = await this.request('/api/merge', 'POST', data);
      if (token === this.token) {this.sources = result.sources || null; this.googleStatus = result.google_status || null;}
      return result;
    }
  }
  const api = {Client, serverURL};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SomhouseShared = api;
})(typeof window !== 'undefined' ? window : this);
