import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false, appType: 'custom', logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
});
after(() => vite.close());
const { pageContext, initTelemetry, returnHome } = await vite.ssrLoadModule('/src/telemetry.ts');
const { Usage } = await vite.ssrLoadModule('/src/usage.ts');

const origin = 'https://www.bounds.dev';
const dirty = '/gallery/?q=alice%40example.com&utm_medium=alice%40example.com&utm_term=' + 'x'.repeat(101)
  + '&utm_id=&utm_source=notes&analytics_debug=1#secret';

function browser(url) {
  const location = new URL(url);
  const scripts = [];
  return {
    location, scripts,
    history: { replaceState(_state, _title, relative) { location.href = new URL(relative, location).href; } },
    document: {
      referrer: 'https://example.org/posts/private/?q=secret',
      createElement: () => ({}),
      head: { appendChild(script) { scripts.push({ src: script.src, search: location.search }); } },
    },
  };
}

test('only production on the two HTTPS site origins goes live', () => {
  for (const [host, prod, want] of [
    [origin, true, true], [origin, false, false], ['http://www.bounds.dev', true, false],
    [origin + ':8443', true, false], [origin + '.invalid', true, false],
    ['https://bounds.dev', true, true], ['http://127.0.0.1:1313', true, false],
  ]) {
    const { live, page } = pageContext({ prod, url: new URL(host + dirty), referrer: host + '/index/?secret#fragment' });
    assert.equal(live, want);
    assert.equal(page.page_referrer, host + '/index/');
    assert.equal(page.page_location, host + '/gallery/?utm_source=notes');
  }
});

test('clean address before tag injection, one config, no explicit live page view', () => {
  const w = browser(origin + dirty);
  initTelemetry(w, true);
  assert.deepEqual(w.scripts, [{ src: 'https://www.googletagmanager.com/gtag/js?id=G-LT0HKHY2J5', search: '?utm_source=notes' }]);
  assert.equal(w.location.hash, '#secret');
  returnHome('sim_menu');
  const calls = w.dataLayer.map(args => Array.from(args));
  assert.deepEqual(calls.map(c => c[0]), ['js', 'set', 'config', 'event']);
  assert.deepEqual(calls[2], ['config', 'G-LT0HKHY2J5', {
    content_group: 'gallery', page_location: origin + '/gallery/?utm_source=notes',
    page_referrer: 'https://example.org/', debug_mode: true,
  }]);
  assert.deepEqual(calls[3], ['event', 'nav_click', { nav_item: 'home', ui_location: 'sim_menu' }]);
  assert.doesNotMatch(JSON.stringify(calls), /secret|private|alice|%40|analytics_debug/);
});

test('blocked history stays offline, local diagnostics stay available', t => {
  const debug = t.mock.method(console, 'debug', () => {});
  for (const host of [origin, 'http://127.0.0.1:1313']) {
    const w = browser(host + dirty);
    w.history.replaceState = () => { throw new Error('blocked'); };
    initTelemetry(w, true);
    returnHome('sim_shell');
    assert.deepEqual(w.scripts, []);
    assert.equal(w.dataLayer, undefined);
    assert.deepEqual(w.__boundsAnalytics, [
      { name: 'page_view', params: { page_location: host + '/gallery/', content_group: 'gallery' } },
      { name: 'nav_click', params: { nav_item: 'home', ui_location: 'sim_shell' } },
    ]);
    assert.equal(w.location.href, host + dirty);
  }
  assert.equal(debug.mock.callCount(), 4);
  assert.equal(debug.mock.calls[0].arguments[0], '[analytics:dev]');
});

test('warmup is silent and reused frame state reports transitions only', () => {
  const w = browser(origin);
  initTelemetry(w, false);
  const usage = new Usage();
  const chapters = [{ id: 'monolith' }, { id: 'dive' }];
  const state = { mode: 'tour', chapter: { index: 0 }, resting: false };
  const frame = () => usage.observe(state, chapters);
  frame();
  assert.equal(w.__boundsAnalytics.length, 1);
  usage.ready();
  frame();
  frame();
  state.chapter.index = 1;
  frame();
  state.resting = true;
  frame();
  frame();
  state.mode = 'flight';
  frame();
  state.mode = 'voyage';
  frame();
  const events = w.__boundsAnalytics.slice(1);
  assert.deepEqual(events.map(e => e.name), ['sim_ready', 'sim_mode_change', 'sim_chapter_view',
    'sim_chapter_view', 'sim_tour_complete', 'sim_mode_change', 'sim_mode_change']);
  assert.equal(events[3].params.chapter_id, 'dive');
  assert.equal(events[3].params.chapter_number, 2);
  assert.equal(events.at(-1).params.mode_from, 'flight');
  assert.ok(events.every(e => e.params.content_id === 'mac-studio' && e.params.mode));
});

test('real Session action hooks send fixed IDs and changes only', async () => {
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.document = { querySelector: () => null };
  const { Session } = await vite.ssrLoadModule('/src/session/session.ts');
  const w = browser(origin);
  initTelemetry(w, false);
  const audio = { muted: false };
  const job = { active: null };
  const noop = () => {};
  const destinations = [];
  const session = Object.assign(Object.create(Session.prototype), {
    state: { mode: 'flight', quality: 'ultra', inspect: null },
    app: { setQuality: noop }, flight: { returnWiring: noop, travelling: true }, story: { open: true },
    travel: (_pose, _size, _cues, name) => destinations.push(name),
    input: { release: noop }, audio: { view: () => audio, setAudio: p => Object.assign(audio, p), play: noop },
    jobs: { view: () => job, run: id => { job.active = id; } },
  });
  session.jump('private visitor text');
  session.toggleOpen();
  assert.equal(destinations.length, 1);
  assert.deepEqual(w.__boundsAnalytics.map(e => e.name), ['page_view']);
  session.jump('desk');
  assert.equal(destinations.length, 2);
  assert.equal(destinations[0], destinations[1]);
  session.inspect('enclosure.1');
  session.inspect('enclosure.2');
  session.inspect(null);
  session.setQuality('ultra');
  session.setQuality('high');
  session.setAudio({ master: 0.5 });
  session.setAudio({ muted: true });
  session.setAudio({ muted: true });
  session.runWorkload('llm');
  session.runWorkload(null);
  session.runWorkload(null);
  const events = w.__boundsAnalytics.slice(1);
  assert.deepEqual(events.map(e => e.name), ['sim_zone_jump', 'sim_part_inspect', 'sim_quality_change',
    'sim_audio_toggle', 'sim_workload', 'sim_workload']);
  assert.equal(events[0].params.zone_id, 'desk');
  assert.equal(events[1].params.part_id, 'enclosure');
  assert.equal(events[2].params.quality_from, 'ultra');
  assert.equal(events[3].params.audio_state, 'muted');
  assert.equal(events[5].params.job_id, 'llm');
  assert.equal(events[5].params.action, 'stop');
  assert.doesNotMatch(JSON.stringify(events), /private visitor/);
});
