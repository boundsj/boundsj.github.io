import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('staging removes Finder metadata but still rejects unknown files and changed assets', t => {
  const root = mkdtempSync(join(tmpdir(), 'gallery-stage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stage = join(root, 'scripts/stage.mjs');
  mkdirSync(join(root, 'scripts'));
  copyFileSync(new URL('../scripts/stage.mjs', import.meta.url), stage);
  const digest = createHash('sha256').update('snapshot').digest('hex');
  writeFileSync(join(root, 'runtime.json'), JSON.stringify({ 'models/test.glb': digest }));
  const run = (...args) => spawnSync(process.execPath, [stage, ...args], {
    encoding: 'utf8', env: { ...process.env, MST_SOURCE: root },
  });

  for (const folder of ['runtime', 'dist']) {
    const dir = join(root, folder);
    mkdirSync(join(dir, 'models'), { recursive: true });
    writeFileSync(join(dir, 'models/test.glb'), 'snapshot');
    const metadata = [join(dir, '.DS_Store'), join(dir, 'models/.DS_Store')];
    for (const path of metadata) writeFileSync(path, 'finder');
    const result = folder === 'runtime' ? run() : run('--verify-dist');
    assert.equal(result.status, 0, result.stderr);
    for (const path of metadata) assert.equal(existsSync(path), false);
  }
  const extra = join(root, 'runtime/unknown');
  writeFileSync(extra, 'unexpected');
  assert.match(run().stderr, /Unexpected file in Gallery runtime directory/);
  rmSync(extra);
  writeFileSync(join(root, 'runtime/models/test.glb'), 'changed');
  assert.match(run().stderr, /Unexpected SHA-256/);

  const source = join(root, 'public/models/test.glb');
  mkdirSync(join(root, 'public/models'), { recursive: true });
  writeFileSync(source, 'bad source');
  assert.match(run('--sync').stderr, /Unexpected SHA-256/);
  assert.equal(readFileSync(join(root, 'runtime/models/test.glb'), 'utf8'), 'changed');
  writeFileSync(source, 'snapshot');
  assert.equal(run('--sync').status, 0);
  assert.equal(run().status, 0);
});
