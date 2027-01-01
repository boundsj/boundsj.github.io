// The publisher against a repository of its own. GitHub and Hugo are stand-ins: nothing leaves this computer.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { leaksIn } from '../leaks.mjs';

const HERE = path.resolve(import.meta.dirname, '..');
const V1 = 'a'.repeat(64), V2 = 'b'.repeat(64);

const GH = `#!/usr/bin/env node
const fs = require('node:fs'), file = process.env.HOME + '/prs.json', prs = JSON.parse(fs.readFileSync(file)), a = process.argv.slice(2), of = (n) => a[a.indexOf(n) + 1];
if (a[0] === 'repo') console.log('somebody/site');
else if (a[1] === 'list') console.log(JSON.stringify(prs.filter((p) => p.state === 'open')));
else if (a[1] === 'create') {
  const url = 'https://github.com/somebody/site/pull/' + (prs.length + 1);
  prs.push({ state: 'open', number: prs.length + 1, url, headRefName: of('--head'), isCrossRepository: false, title: of('--title'), body: fs.readFileSync(of('--body-file'), 'utf8') });
  fs.writeFileSync(file, JSON.stringify(prs));
  console.log(url);
}
`;
/** Hugo: copies static/ and the pictures, and makes an index page from data/gallery. */
const MISE = `#!/usr/bin/env node
const fs = require('node:fs'), a = process.argv, out = a[a.indexOf('--destination') + 1];
fs.writeFileSync(process.env.HOME + '/hugo', a[3]);
if (fs.existsSync(process.env.HOME + '/slow')) { fs.writeFileSync(process.env.HOME + '/building', ''); setInterval(() => {}, 1000); return; }
fs.cpSync('static', out, { recursive: true });
if (!fs.existsSync(process.env.HOME + '/no-picture')) fs.cpSync('assets', out, { recursive: true });
fs.writeFileSync(out + '/gallery/index.html', fs.readdirSync('data/gallery').map((f) => '<a href=/gallery/' + f.slice(0, -5) + '/>').join(''));
`;

function setUp(t) {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'publisher-test-'))), root = path.join(home, 'site'), temp = path.join(home, 'tmp');
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home, TMPDIR: temp, PATH: [path.join(home, 'bin'), path.dirname(process.execPath), '/usr/bin', '/bin'].join(':'), GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const write = (base, files) => { for (const [f, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(base, f)), { recursive: true }); writeFileSync(path.join(base, f), text); } };
  mkdirSync(temp);
  write(home, { '.gitconfig': '[user]\nname = Test\nemail = test@example.com\n', 'prs.json': '[]', 'bin/gh': GH, 'bin/mise': MISE });
  write(root, { 'config.toml': "baseURL = 'https://www.example.com/'\ntitle = 'example.com'\n", '.github/workflows/hugo.yml': 'env:\n  HUGO_VERSION: 1.2.3\n', 'scripts/check-private-hosts.sh': '#!/bin/sh\n', 'README.md': 'x', '.gitignore': 'dist/\n' });
  for (const f of ['bin/gh', 'bin/mise', 'site/scripts/check-private-hosts.sh']) chmodSync(path.join(home, f), 0o755);
  cpSync(HERE, path.join(root, 'tools/gallery-publisher'), { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', path.join(home, 'github.git')], { env });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'start');
  git('remote', 'add', 'origin', path.join(home, 'github.git'));
  git('push', '-q', 'origin', 'main');

  const prs = (change) => { const file = path.join(home, 'prs.json'), all = JSON.parse(readFileSync(file)); if (change) { change(all); writeFileSync(file, JSON.stringify(all)); } return all; };
  const start = (verb, { version = V1, files = {}, title = 'Alto', id = 'alto' } = {}) => {
    const given = mkdtempSync(path.join(home, 'given-'));
    write(given, { 'card.jpg': 'picture', ...Object.fromEntries(Object.entries({ 'index.html': '<head><title>x</title></head><p>hello', 'models/a.glb': 'model', ...files }).map(([f, s]) => [`site/${f}`, s])) });
    write(given, { 'request.json': JSON.stringify({ format: 'gallery-publication/1', gallery: { id, title, description: 'A computer.' }, version, ...(verb === 'publish' ? { site: { path: path.join(given, 'site') }, image: { path: path.join(given, 'card.jpg') } } : {}) }) });
    return spawn(process.execPath, [path.join(root, 'tools/gallery-publisher/publish.mjs'), verb, path.join(given, 'request.json')], { cwd: home, env, stdio: ['ignore', 'pipe', 'inherit'] });
  };
  const ask = (verb, how) => new Promise((resolve) => {
    const child = start(verb, how);
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', () => { const last = JSON.parse(out.trim().split('\n').at(-1)); resolve(last.event === 'done' ? last.result : { error: last.message }); });
  });
  const merge = (n) => { const { headRefName } = prs()[n - 1]; git('fetch', '-q', 'origin'); git('push', '-q', 'origin', `origin/${headRefName}:main`); prs((all) => { all[n - 1].state = 'merged'; }); };
  const onGitHub = (ref) => { git('fetch', '-q', 'origin'); return git('ls-tree', '-r', '--name-only', `origin/${ref}`).split('\n').filter((f) => f.includes('gallery/') && !f.startsWith('tools')); };
  return { home, root, temp, git, prs, start, ask, merge, onGitHub };
}

test('from the first pull request to an update of what is live', async (t) => {
  const { home, root, temp, git, prs, ask, merge, onGitHub } = setUp(t), review = 'https://github.com/somebody/site/pull/1', url = 'https://www.example.com/gallery/alto/';
  // Somebody is at work in the repository.
  writeFileSync(path.join(root, 'README.md'), 'not saved yet');
  const main = git('rev-parse', 'origin/main'), head = git('rev-parse', 'HEAD');
  assert.deepEqual(await ask('status'), { state: 'new' });
  assert.deepEqual(await ask('publish', { files: { 'dist/x.js': '1' } }), { state: 'review', review });
  const [pr] = prs(), branch = pr.headRefName;
  assert.match(branch, /^gallery\/alto-[0-9a-f]{8}$/);
  assert.deepEqual(onGitHub(branch), ['assets/gallery/alto.jpg', 'data/gallery/alto.json', 'static/gallery/alto/dist/x.js', 'static/gallery/alto/index.html', 'static/gallery/alto/models/a.glb']);
  assert.equal(pr.title, 'Gallery: add Alto');
  assert.match(pr.body, /^Adds \[Alto\]\(https:\/\/www\.example\.com\/gallery\/alto\/\)[^]*raw\.githubusercontent\.com\/somebody\/site\/[0-9a-f]{40}\/assets\/gallery\/alto\.jpg/);
  assert.equal(readFileSync(path.join(home, 'hugo'), 'utf8'), 'hugo-extended@1.2.3');
  // Nothing went live, and nothing here was touched.
  assert.deepEqual([git('ls-remote', 'origin', 'main').split('\t')[0], git('rev-parse', 'HEAD'), git('status', '--porcelain'), readdirSync(temp), git('worktree', 'list').split('\n').length], [main, head, 'M README.md', [], 1]);

  assert.deepEqual(await ask('status'), { state: 'review', review });
  assert.match((await ask('status', { version: V2 })).message, /^The gallery has changed since/);
  assert.match((await ask('publish', { files: { 'dist/x.js': '1' } })).message, /^Nothing has changed since the pull request/);
  // An open pull request is added to, and what others did in it stays.
  const other = path.join(home, 'other');
  git('clone', '-q', '-b', branch, path.join(home, 'github.git'), other);
  writeFileSync(path.join(other, 'note.txt'), 'by hand');
  git('-C', other, 'add', '-A');
  git('-C', other, 'commit', '-qm', 'by hand');
  git('-C', other, 'push', '-q');
  assert.deepEqual(await ask('publish', { version: V2, files: { 'b.js': '2' } }), { state: 'review', review });
  assert.deepEqual([prs().length, onGitHub(branch).includes('static/gallery/alto/dist/x.js'), git('show', `origin/${branch}:note.txt`)], [1, false, 'by hand']);

  merge(1);
  assert.deepEqual(await ask('status', { version: V2 }), { state: 'live', url });
  assert.deepEqual(await ask('status'), { state: 'changed', url });
  const same = await ask('publish', { version: V1, files: { 'b.js': '2' } });
  assert.deepEqual([same.state, same.message, prs().length], ['live', 'Nothing has changed since it was published.', 1]);
  const day = JSON.parse(git('show', 'origin/main:data/gallery/alto.json')).published;
  assert.deepEqual(await ask('publish', { title: 'Xerox Alto', files: { 'b.js': '2' } }), { state: 'review', review: 'https://github.com/somebody/site/pull/2', url });
  assert.equal(prs()[1].title, 'Gallery: update Xerox Alto');
  git('fetch', '-q', 'origin');
  assert.equal(JSON.parse(git('show', `origin/${prs()[1].headRefName}:data/gallery/alto.json`)).published, day);
});

test('two galleries do not get in each other\'s way, and a pull request from a fork is not taken for ours', async (t) => {
  const { prs, ask, merge } = setUp(t);
  prs((all) => all.push({ state: 'open', number: 1, url: 'https://github.com/x/1', headRefName: 'gallery/alto-aaaaaaaa', isCrossRepository: true }));
  assert.equal((await ask('status')).state, 'new');
  assert.equal((await ask('publish')).review, 'https://github.com/somebody/site/pull/2');
  assert.equal((await ask('publish', { id: 'mac' })).review, 'https://github.com/somebody/site/pull/3');
  merge(2);
  assert.deepEqual([(await ask('status')).state, (await ask('status', { id: 'mac' })).state], ['live', 'review']);
});

test('a pull request that was turned down does not stand in the way of the next one', async (t) => {
  const { prs, ask } = setUp(t);
  await ask('publish');
  prs((all) => { all[0].state = 'closed'; });
  assert.deepEqual(await ask('publish'), { state: 'review', review: 'https://github.com/somebody/site/pull/2' });
});

test('a shared link shows the words and the picture of the index page', async (t) => {
  const { home, git, prs, ask } = setUp(t);
  await ask('publish', { title: 'Alto "1" & <2>' });
  git('fetch', '-q', 'origin');
  const page = git('show', `origin/${prs()[0].headRefName}:static/gallery/alto/index.html`);
  const tags = Object.fromEntries([...page.slice(0, page.indexOf('</head>')).matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g)].map((m) => m.slice(1)));
  assert.match(tags['og:image'], /^https:\/\/www\.example\.com\/gallery\/alto\.jpg\?v=[0-9a-f]{8}$/);
  assert.deepEqual([tags['og:title'], tags['og:description'], tags['og:url'], tags['og:site_name'], tags['twitter:card']],
    ['Alto &#34;1&#34; &#38; &#60;2&#62;', 'A computer.', 'https://www.example.com/gallery/alto/', 'example.com', 'summary_large_image']);
  // A picture that would be missing on the site is found out before.
  writeFileSync(path.join(home, 'no-picture'), '');
  assert.match((await ask('publish', { id: 'mac' })).error, /does not have the picture \/gallery\/mac\.jpg/);
});

test('what does not belong into a public repository is not sent', async (t) => {
  const { prs, ask, git } = setUp(t);
  for (const [how, says] of [
    [{ files: { 'a.js': `x = '${'ghp_' + 'a1B2'.repeat(9)}'` } }, /^a\.js holds a token of GitHub\.$/],
    [{ files: { '.env': 'x' } }, /^\.env does not belong in a gallery\.$/],
    [{ title: ['http://mac.tail1', 'ts', 'net'].join('.') }, /^The words hold the name of a computer in a private network\.$/],
    [{ id: '../x' }, /^The name of the gallery can only have/],
  ]) assert.match((await ask('publish', how)).error, says);
  assert.deepEqual([prs(), git('ls-remote', '--heads', 'origin').split('\n').length], [[], 1]);
});

test('stopped in the middle, it leaves nothing behind', async (t) => {
  const { home, temp, git, prs, start } = setUp(t);
  writeFileSync(path.join(home, 'slow'), '');
  const child = start('publish'), ended = new Promise((resolve) => child.on('close', resolve));
  while (!existsSync(path.join(home, 'building'))) await new Promise((r) => setTimeout(r, 30));
  child.kill('SIGTERM');
  await ended;
  assert.deepEqual([readdirSync(temp), git('worktree', 'list').split('\n').length, prs(), git('ls-remote', '--heads', 'origin').split('\n').length], [[], 1, [], 1]);
});

test('this publisher is public, and holds nothing that is not', () => {
  for (const f of readdirSync(HERE, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())) {
    const text = readFileSync(path.join(f.parentPath, f.name), 'utf8');
    assert.deepEqual([f.name, leaksIn(text), /[\w.+-]+@(?!example\.com)[\w-]+\.(?:com|net|org|dev)\b/.test(text)], [f.name, [], false]);
  }
});
