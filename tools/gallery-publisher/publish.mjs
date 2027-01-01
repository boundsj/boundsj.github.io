#!/usr/bin/env node
// Publishes a gallery of Gallery Builder on this site: status <request.json> | publish <request.json>
// It opens a pull request, or adds to the one that is open. It never merges, and never pushes to the main branch.
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { placesOf, readRequest, writeEntry } from './entry.mjs';
import { buildSite, run, Site, stopAll } from './site.mjs';

const say = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const progress = (share, note) => say({ event: 'progress', share, note });
const MB = (bytes) => `${Math.round(bytes / 1e6)} MB`;

/** How things stand, without changing any. */
export async function status(site, { gallery: { id }, version }) {
  const [, open] = await Promise.all([site.fetch('main'), site.open(id)]), live = await site.entry(id), url = live ? site.url(id) : undefined;
  if (open) {
    await site.fetch(open.headRefName);
    const isSame = (await site.entry(id, open.headRefName))?.version === version;
    return { state: 'review', review: open.url, url, ...(isSame ? {} : { message: 'The gallery has changed since the pull request was made.' }) };
  }
  if (!live) return { state: 'new' };
  return { state: live.version === version ? 'live' : 'changed', url };
}

function words({ gallery: { id, title, description } }, { isNew, site, sha, name, files, bytes }) {
  return `${isNew ? 'Adds' : 'Updates'} [${title}](${site.url(id)}) in the gallery.

![${title}](https://raw.githubusercontent.com/${name}/${sha}/${placesOf(id).image})

> ${description}

${files} ${files === 1 ? 'file' : 'files'} changed. With this the site is ${MB(bytes)} large, and GitHub Pages takes 1,000 MB.

The whole site was built with the Hugo of the deploy, and the files were looked through for keys and private addresses. Merging puts it online.
`;
}

export async function publish(site, request, { today, onCheckout = () => {} }) {
  const { gallery: { id, title } } = request;
  progress(0.02, 'asking GitHub how things stand');
  const [, open] = await Promise.all([site.fetch('main'), site.open(id)]);
  if (open) await site.fetch(open.headRefName);
  progress(0.1, 'getting a fresh copy of the site');
  const copy = await site.checkout(open?.headRefName ?? 'main');
  onCheckout(copy);
  try {
    if (open) {
      // What is in the pull request stays, also if somebody else has added to it.
      await copy.git('merge', '--quiet', '--no-edit', 'origin/main').catch(() => { throw new Error(`The open pull request does not fit the site any more. Close it, then publish again: ${open.url}`); });
    }
    progress(0.25, 'putting the gallery in its place');
    const live = await site.entry(id);
    await writeEntry(copy.root, request, today, site);
    const mine = Object.values(placesOf(id));
    // Nothing that a rule in .gitignore happens to match may be missing later.
    await copy.git('add', '--force', '--all', '--', ...mine);
    const changed = (await copy.git('diff', '--cached', '--name-only')).split('\n').filter(Boolean);
    const isWorthIt = changed.some((f) => f !== placesOf(id).data) || (changed.length > 0 && await sameWords(copy, id) === false);
    if (!isWorthIt) {
      return open ? { state: 'review', review: open.url, url: live ? site.url(id) : undefined, message: 'Nothing has changed since the pull request was made.' }
        : { state: 'live', url: site.url(id), message: 'Nothing has changed since it was published.' };
    }
    progress(0.35, 'building the whole site');
    const { bytes, isNearlyFull } = await buildSite(copy, id);
    if (isNearlyFull) say({ event: 'log', level: 'warn', message: `The site is ${MB(bytes)} large now. GitHub Pages takes 1,000 MB.` });

    progress(0.8, 'sending it to GitHub');
    await copy.git('commit', '--quiet', '-m', `${live ? 'Update' : 'Publish'} ${title} in the gallery`);
    // A new name each time: the branch of a pull request that was closed may still be there.
    const branch = open?.headRefName ?? `gallery/${id}-${randomBytes(4).toString('hex')}`;
    await copy.git('push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`);
    if (open) return { state: 'review', review: open.url, url: live ? site.url(id) : undefined };

    progress(0.93, 'opening the pull request');
    const { out: name } = await run(site.gh, ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { cwd: site.root });
    const body = path.join(copy.folder, 'body.md');
    await writeFile(body, words(request, { isNew: !live, site, sha: await copy.git('rev-parse', 'HEAD'), name, files: changed.length, bytes }));
    const { out } = await run(site.gh, ['pr', 'create', '--base', 'main', '--head', branch, '--title', `Gallery: ${live ? 'update' : 'add'} ${title}`, '--body-file', body], { cwd: copy.root });
    return { state: 'review', review: out.split('\n').findLast((l) => l.startsWith('https://')), url: live ? site.url(id) : undefined };
  } finally {
    await copy.close();
  }
}

/** Whether only the version differs, which nobody can see on the page. */
async function sameWords(copy, id) {
  const { data } = placesOf(id), [before, after] = await Promise.all([copy.git('show', `HEAD:${data}`).catch(() => '{}'), copy.git('show', `:${data}`)]).then((all) => all.map(JSON.parse));
  return ['title', 'description', 'published'].every((k) => before[k] === after[k]);
}

async function main() {
  const [verb, file] = process.argv.slice(2);
  if (!['status', 'publish'].includes(verb) || !file) throw new Error('Usage: node publish.mjs status|publish <request.json>');
  const root = (await run('git', ['rev-parse', '--show-toplevel'], { cwd: import.meta.dirname })).out, site = new Site(root);
  const request = await readRequest(file, { whole: verb === 'publish' });
  if (verb === 'status') return status(site, request);
  let copy;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, async () => {
    stopAll();
    await copy?.close().catch(() => {});
    process.exit(1);
  });
  return publish(site, request, { today: new Date().toLocaleDateString('sv-SE'), onCheckout: (c) => { copy = c; } });
}

if (import.meta.main) {
  main().then((result) => say({ event: 'done', result }), (e) => {
    say({ event: 'error', message: e.message });
    process.exitCode = 1;
  });
}
