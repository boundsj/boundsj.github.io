// Exercise the built pre-paint script and the deferred picker with the same local clock.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('public/index.html', 'utf8');
const init = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)]
  .map(m => m[1]).find(s => s.includes('bounds-crt'));
const picker = fs.readFileSync('themes/bounds-ascii/assets/js/theme.js', 'utf8');
const cutoff = new Date(2027, 0, 2).getTime();

function visit(now, saved, dark = false, cssApplied = true) {
  const root = { dataset: {}, classList: { toggle() {}, contains() {} } };
  const media = { matches: dark, addEventListener(_, fn) { this.change = fn; } };
  const buttons = ['light', 'dark', 'holiday'].map(themeMode => ({
    dataset: { themeMode }, addEventListener(_, fn) { this.click = fn; },
    setAttribute(_, value) { this.pressed = value === 'true'; },
  }));
  const storage = new Map(saved ? [['bounds-crt', saved]] : []);
  let written = '', timer, mounted = false;
  // Chrome can expose a non-null sheet even when the request failed.
  let link = { sheet: {}, remove() { link = null; } };
  const events = new Map();
  const listeners = {
    addEventListener(name, fn) { events.set(name, fn); },
    removeEventListener(name) { events.delete(name); },
  };
  const context = vm.createContext({
    ...listeners,
    Date: class extends Date { static now() { return now; } },
    localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
    matchMedia: () => media,
    getComputedStyle: () => ({ getPropertyValue: name =>
      name === '--holiday-ready' && link && cssApplied ? '1' : '' }),
    boundsHoliday() { mounted = true; return () => { mounted = false; }; },
    setTimeout(fn, delay) {
      assert.ok(!timer, 'only one cutoff timer');
      timer = { fn, delay };
      return timer;
    },
    clearTimeout(id) { if (id === timer) timer = null; },
    document: {
      ...listeners,
      documentElement: root, write(s) { written += s; },
      getElementById: () => written ? link : null,
      querySelector: () => null,
      querySelectorAll: s => s === '[data-theme-mode]' ? buttons : [],
    },
  });
  context.window = context;
  vm.runInContext(init, context);
  const first = root.dataset.theme;
  for (const ext of ['css', 'js']) {
    assert.equal(written.includes('/' + ext + '/holiday.'), first === 'holiday');
  }
  vm.runInContext(picker, context);
  if (cssApplied) assert.equal(root.dataset.theme, first);
  assert.deepEqual(buttons.filter(b => b.pressed).map(b => b.dataset.themeMode), [root.dataset.theme]);
  return {
    mode: () => root.dataset.theme,
    saved: () => storage.get('bounds-crt'),
    mounted: () => mounted,
    linked: () => !!link,
    delay: () => timer?.delay,
    resume(event, time) { now = time; events.get(event)?.(); },
    flip() { media.matches = !media.matches; media.change(); },
    midnight() { assert.equal(timer.delay, cutoff - now); now = cutoff; timer.fn(); },
    select(mode) { buttons.find(b => b.dataset.themeMode === mode).click(); },
  };
}

test('an unapplied holiday sheet is removed before any decorations mount', () => {
  for (const dark of [false, true]) {
    const page = visit(cutoff - 1, null, dark, false);
    assert.equal(page.mode(), dark ? 'dark' : 'light');
    assert.equal(page.mounted(), false);
    assert.equal(page.linked(), false);
    assert.equal(page.saved(), undefined);
    page.flip();
    assert.equal(page.mode(), dark ? 'light' : 'dark');
  }
  const explicit = visit(cutoff, 'holiday', false, false);
  assert.equal(explicit.mode(), 'dark');
  assert.equal(explicit.saved(), 'holiday');
  assert.equal(explicit.linked(), false);
  assert.equal(explicit.mounted(), false);
});

test('wake and page restore reschedule before midnight and catch up after sleep', () => {
  for (const event of ['visibilitychange', 'pageshow']) {
    const page = visit(cutoff - 60000);
    page.resume(event, cutoff - 5000);
    assert.equal(page.delay(), 5000);
    assert.equal(page.mounted(), true);
    page.resume(event, cutoff + 60000);
    assert.equal(page.mode(), 'light');
    assert.equal(page.delay(), undefined);
    assert.equal(page.mounted(), false);
    assert.equal(page.saved(), undefined);
    const manual = visit(cutoff - 60000);
    manual.select('holiday');
    manual.resume(event, cutoff + 60000);
    assert.equal(manual.mode(), 'holiday');
    assert.equal(manual.delay(), undefined);
  }
});

test('automatic holiday survives system changes until local January 2, then follows the system', () => {
  const page = visit(cutoff - 1);
  assert.equal(page.mode(), 'holiday');
  page.flip();
  assert.equal(page.mode(), 'holiday');
  page.midnight();
  assert.equal(page.mode(), 'dark');
  page.flip();
  assert.equal(page.mode(), 'light');
  assert.equal(page.saved(), undefined);
  assert.equal(visit(cutoff).mode(), 'light');
  assert.equal(visit(cutoff + 1, null, true).mode(), 'dark');
  assert.equal(visit(cutoff - 1, 'unknown').mode(), 'holiday');
});

test('explicit and migrated choices win on either side of midnight', () => {
  for (const now of [cutoff - 1, cutoff]) {
    for (const [saved, mode] of Object.entries({ light: 'light', dark: 'dark', holiday: 'holiday',
      paper: 'light', arcade: 'dark', green: 'dark', amber: 'dark', crt: 'dark' })) {
      const page = visit(now, saved);
      page.flip();
      assert.equal(page.mode(), mode);
      assert.equal(page.saved(), mode);
    }
  }
  const page = visit(cutoff - 1);
  page.select('holiday');
  assert.equal(page.saved(), 'holiday');
  page.select('light');
  page.flip();
  assert.equal(page.mode(), 'light');
  assert.equal(page.saved(), 'light');
});
