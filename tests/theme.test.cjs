'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {browser, family} = require('./helpers/browser.cjs');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const KEY = 'somhouse-theme-v1', QUERY = '(prefers-color-scheme: dark)';

// The phone's own dark-mode switch, as matchMedia reports it.
function phoneSetting(dark) {
 const list = {matches: dark, listeners: [], addEventListener(type, fn) { if (type === 'change') this.listeners.push(fn); },
  flip(value) { this.matches = value; for (const fn of this.listeners) fn({matches: value}); }};
 return list;
}
// A phone with the theme feature turned on; the feature file runs after the page, as it does in features.js.
function phone({dark = false, server = family(), local} = {}) {
 const b = browser({features: {theme: 'all'}, server, ...(local ? {local} : {})});
 const list = phoneSetting(dark);
 b.context.matchMedia = q => (q === QUERY ? list : {matches: false});
 b.context.document.documentElement = {dataset: {}};
 b.eval(read('features/theme.js'));
 return {b, list, html: () => b.context.document.documentElement, meta: () => b.get('meta[name="theme-color"]')};
}
const settings = b => { b.eval("page='settings';render()"); return b.get('#content').innerHTML; };

test('settings offers three choices and starts by following the phone', async () => {
 const {b, html} = phone();
 await b.login();
 const view = settings(b);
 assert.match(view, /<h1>설정<\/h1>/);
 assert.match(view, /밝게/); assert.match(view, /어둡게/); assert.match(view, /휴대폰 설정 따라가기/);
 assert.match(view, /data-theme-pick="system" aria-pressed="true"/);
 assert.match(view, /data-theme-pick="dark" aria-pressed="false"/);
 assert.equal(b.local.get(KEY), 'system', 'the default is saved so the next launch can paint before the first frame');
 assert.equal(html().dataset.theme, undefined);
 assert.equal(b.eval('document.title'), '설정 · 솜하우스');
});

test("'어둡게' darkens the screen and the address bar at once and is kept only on this phone", async () => {
 const {b, html, meta} = phone();
 await b.login();
 settings(b);
 const before = b.calls.length;
 assert.equal(await b.eval("SomhouseFeatures.click({dataset:{themePick:'dark'}})"), true);
 assert.equal(html().dataset.theme, 'dark');
 assert.equal(meta().content, '#1c201e');
 assert.equal(b.local.get(KEY), 'dark');
 assert.match(b.get('#content').innerHTML, /data-theme-pick="dark" aria-pressed="true"/, 'the page redraws right away');
 assert.ok(b.calls.slice(before).every(c => !['POST', 'PUT', 'DELETE'].includes(c.options?.method)), 'nothing is sent to the server');
 await b.eval("SomhouseFeatures.click({dataset:{themePick:'light'}})");
 assert.equal(html().dataset.theme, undefined);
 assert.equal(meta().content, '#f8f5ef');
 assert.equal(await b.eval("SomhouseFeatures.click({dataset:{themePick:'purple'}})"), true);
 assert.equal(b.local.get(KEY), 'light', 'an unknown value changes nothing');
});

test('the choice survives closing and reopening the app', async () => {
 const local = new Map([['somhouse-v1', JSON.stringify({records: [], schedule: [], shopping: []})]]);
 const first = phone({local});
 await first.b.login();
 await first.b.eval("SomhouseFeatures.click({dataset:{themePick:'dark'}})");
 const again = phone({local});
 assert.equal(again.html().dataset.theme, 'dark', 'applied as soon as the file runs, before login');
 assert.equal(again.b.eval('SomhouseFeatures.theme.choice()'), 'dark');
});

test("following the phone switches with the phone's dark mode without reopening", async () => {
 const {b, list, html, meta} = phone({dark: false});
 await b.login();
 settings(b);
 list.flip(true);
 assert.equal(html().dataset.theme, 'dark');
 assert.equal(meta().content, '#1c201e');
 assert.match(b.get('#content').innerHTML, /지금은 어두운/, 'the settings page says what is shown now');
 list.flip(false);
 assert.equal(html().dataset.theme, undefined);
 await b.eval("SomhouseFeatures.click({dataset:{themePick:'light'}})");
 list.flip(true);
 assert.equal(html().dataset.theme, undefined, 'a fixed choice ignores the phone');
});

test("one phone's choice does not reach another phone of the family", async () => {
 const server = family();
 const mine = phone({server}), theirs = phone({server, dark: false});
 await mine.b.login(); await theirs.b.login();
 await mine.b.eval("SomhouseFeatures.click({dataset:{themePick:'dark'}})");
 await theirs.b.eval('refreshShared(true)');
 assert.equal(theirs.b.eval('SomhouseFeatures.theme.choice()'), 'system');
 assert.equal(theirs.html().dataset.theme, undefined);
 assert.equal(server.settings, undefined, 'nothing about the screen is stored for the family');
 assert.ok(mine.b.calls.every(c => !String(c.options?.body || '').includes('theme')));
});

test('without the feature turned on nothing changes', async () => {
 const b = browser({local: new Map([['somhouse-v1', JSON.stringify({records: [], schedule: [], shopping: []})], [KEY, 'dark']])});
 b.context.document.documentElement = {dataset: {}};
 b.eval(read('features/theme.js'));
 await b.login();
 assert.equal(b.context.document.documentElement.dataset.theme, undefined);
 assert.equal(b.eval("SomhouseFeatures.page('settings')"), null);
});

// The small script at the top of index.html, run alone as the browser would before the stylesheet.
function firstPaint(saved, {dark = false, features = null} = {}) {
 const script = read('index.html').match(/<script>([\s\S]*?)<\/script>/)[1];
 const meta = {content: '#f8f5ef'}, element = {dataset: {}}, events = {};
 const context = {localStorage: {getItem: k => (k === KEY ? saved : null)}, matchMedia: q => ({matches: q === QUERY && dark}),
  document: {documentElement: element, querySelector: s => (s === 'meta[name="theme-color"]' ? meta : null), addEventListener: (n, fn) => { events[n] = fn; }}};
 context.window = context;
 vm.createContext(context);
 vm.runInContext(script, context);
 const loaded = () => { context.SOMHOUSE_FEATURES = features; events.DOMContentLoaded?.(); };
 return {element, meta, loaded};
}

test('the saved choice is painted before the first frame so a dark phone never flashes light', () => {
 assert.ok(read('index.html').indexOf('<script>') < read('index.html').indexOf('style.css'), 'runs before the stylesheet');
 let run = firstPaint('dark');
 assert.equal(run.element.dataset.theme, 'dark'); assert.equal(run.meta.content, '#1c201e');
 run = firstPaint('system', {dark: true});
 assert.equal(run.element.dataset.theme, 'dark');
 run = firstPaint('system', {dark: false});
 assert.equal(run.element.dataset.theme, undefined); assert.equal(run.meta.content, '#f8f5ef');
 run = firstPaint('light', {dark: true});
 assert.equal(run.element.dataset.theme, undefined);
 run = firstPaint(null, {dark: true});
 assert.equal(run.element.dataset.theme, undefined, 'never saved means the feature has not run here yet');
 run = firstPaint('dark', {features: {theme: 'all'}}); run.loaded();
 assert.equal(run.element.dataset.theme, 'dark');
 run = firstPaint('dark', {features: {}}); run.loaded();
 assert.equal(run.element.dataset.theme, undefined, 'a deployment that turns it off gets the light screen back');
});

const css = read('style.css');
const block = pattern => Object.fromEntries([...css.match(pattern)[1].matchAll(/--([a-z-]+):(#[0-9a-f]{3,8})/g)].map(m => [m[1], m[2]]));
const light = block(/:root\{color-scheme:light;([^}]*)\}/), dark = block(/:root\[data-theme="dark"\]\{([^}]*)\}/);

test('every screen color comes from the variables, and the dark set defines each one', () => {
 assert.deepEqual(Object.keys(dark).sort(), Object.keys(light).sort());
 const rest = css.replace(/:root\{color-scheme:light;[^}]*\}/, '').replace(/:root\[data-theme="dark"\]\{[^}]*\}/, '');
 const literal = [...new Set(rest.match(/#[0-9a-fA-F]{3,8}\b/g))].sort();
 // Google's brand letter, the dialog backdrop (variables do not reach ::backdrop everywhere), a shadow and print.
 assert.deepEqual(literal, ['#0003', '#25372b80', '#4285f4', '#ccc', '#fff'].sort());
 assert.match(css, /dialog\{[^}]*background:var\(--surface\);color:var\(--text\)/, 'pop-ups follow the theme too');
 assert.match(css, /input,select,textarea\{[^}]*background:var\(--input-bg\);color:var\(--input-text\)/);
 assert.ok(css.indexOf('@media screen{:root[data-theme="dark"]') >= 0, 'printing stays light');
});

// WCAG relative luminance and contrast ratio.
const lum = hex => {
 const v = hex.replace('#', ''), full = v.length === 3 ? [...v].map(x => x + x).join('') : v.slice(0, 6);
 const [r, g, b] = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
 return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('the dark screen is dark gray, not black, and text and buttons stay easy to read', () => {
 assert.notEqual(dark.bg, '#000'); assert.notEqual(dark.bg, '#000000');
 assert.ok(lum(dark.bg) > 0.005 && lum(dark.bg) < 0.03, 'dark gray background');
 assert.ok(lum(dark.text) < 0.85, 'text is softened rather than pure white');
 const pairs = [['text', 'bg'], ['text', 'surface'], ['text-soft', 'surface'], ['text-soft', 'bg'], ['text-mid', 'surface'], ['text-body', 'surface'],
  ['muted', 'surface'], ['muted', 'bg'], ['strong', 'surface'], ['on-accent', 'accent'], ['on-accent', 'wake'], ['chip-text', 'chip'],
  ['secondary-text', 'secondary-bg'], ['badge-text', 'badge-bg'], ['input-text', 'input-bg'], ['link', 'surface'], ['danger', 'danger-bg'],
  ['warn-text', 'warn-bg'], ['warn-badge-text', 'warn-badge-bg'], ['toast-text', 'toast-bg'], ['toast-link', 'toast-bg'], ['red', 'cal-day'],
  ['blue', 'blue-bg'], ['sleep', 'cal-day'], ['dday', 'dday-bg'], ['soon', 'soon-bg'], ['mom', 'mom-bg'], ['baby', 'baby-bg'],
  ['guess', 'surface'], ['timer', 'timer-bg'], ['text', 'bubble'], ['text', 'guess-bg'], ['more-text', 'bg'], ['strong', 'nav-active-bg']];
 for (const [fg, bg] of pairs) assert.ok(contrast(dark[fg], dark[bg]) >= 4.5, `${fg} on ${bg}: ${contrast(dark[fg], dark[bg]).toFixed(2)}`);
});

test('the address bar colors match the page background in both sets', () => {
 const script = read('index.html').match(/<script>([\s\S]*?)<\/script>/)[1];
 const {b} = phone();
 const colors = JSON.parse(b.eval('JSON.stringify(SomhouseFeatures.theme.COLORS)'));
 assert.deepEqual(colors, {light: light.bg, dark: dark.bg});
 assert.ok(script.includes(`'${dark.bg}'`) && script.includes(`'${light.bg}'`));
 assert.match(read('index.html'), /<meta name="theme-color" content="#f8f5ef">/);
});
