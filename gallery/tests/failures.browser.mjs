// Optional Chrome regression tests. Run from gallery with node --test tests/failures.browser.mjs.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

let server, browser;
before(async () => {
  server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, ws: false } });
  await server.listen();
  browser = await chromium.launch({ channel: 'chrome' });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function shell(t) {
  const page = await browser.newPage({ hasTouch: true });
  t.after(() => page.close());
  await page.goto(server.resolvedUrls.local[0]);
  await page.getByRole('button', { name: 'Load anyway' }).waitFor();
  return page;
}

async function checkFailure(page, reason) {
  const alert = page.getByRole('alert');
  await alert.waitFor();
  const back = alert.getByRole('link', { name: '← Back to bounds.dev' });
  assert.equal(await back.getAttribute('href'), '../');
  await back.click({ trial: true });
  assert.equal(await alert.evaluate(el => getComputedStyle(el).opacity), '1');
  const errors = await page.evaluate(() => window.__boundsAnalytics.filter(e => e.name === 'sim_error'));
  assert.deepEqual(errors.map(e => e.params.reason), [reason]);
}

test('a failed stage download shows reload advice and a single load event', async t => {
  const page = await shell(t);
  const stage = '**/src/stages/studio.ts*';
  await page.route(stage, route => route.abort());
  const failed = page.waitForEvent('requestfailed', req => req.url().includes('/src/stages/studio.ts'));
  await page.getByRole('button', { name: 'Load anyway' }).click();
  await failed;
  await checkFailure(page, 'load');
  assert.match(await page.getByRole('alert').innerText(), /reload/);
});

test('device loss displays the recovery links outside a hidden HUD', async t => {
  const page = await shell(t);
  await page.evaluate(async () => {
    const ui = document.getElementById('ui');
    Object.assign(ui.style, { opacity: '0', visibility: 'hidden' });
    ui.append('old HUD');
    const { fatal } = await import('/src/site.ts');
    fatal('lost', 'voyage');
  });
  await checkFailure(page, 'lost');
  assert.equal(await page.locator('#ui').innerHTML(), '');
  await page.getByRole('link', { name: 'Start again' }).click({ trial: true });
});
