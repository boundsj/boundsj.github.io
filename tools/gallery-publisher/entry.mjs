// One gallery on this site is three things, all named after it:
//   data/gallery/<id>.json     title, description, when it was published
//   assets/gallery/<id>.jpg    the picture on the index page and of a shared link
//   static/gallery/<id>/       the finished gallery, as Gallery Builder made it
// No file is shared between two galleries, so their pull requests never get in each other's way.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { cp, lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { leaksIn } from './leaks.mjs';

/** GitHub refuses files of more than 100 MB. */
const LARGEST = 50e6;

export const placesOf = (id) => ({ data: `data/gallery/${id}.json`, image: `assets/gallery/${id}.jpg`, site: `static/gallery/${id}` });

const isText = (v) => typeof v === 'string' && v.trim() !== '';

/** The request of Gallery Builder (docs/publishing.md there). Names in it become paths here, so they are checked first. */
export async function readRequest(file, { whole }) {
  const r = JSON.parse(await readFile(file, 'utf8')), { id, title, description } = r.gallery ?? {};
  if (r.format !== 'gallery-publication/1') throw new Error(`This publisher reads 'gallery-publication/1', not ${JSON.stringify(r.format)}.`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id ?? '')) throw new Error('The name of the gallery can only have small letters, digits and hyphens.');
  if (!/^[0-9a-f]{8,64}$/.test(r.version ?? '')) throw new Error('The request has no version.');
  if (whole && !(isText(title) && isText(description))) throw new Error('The gallery needs a title and a description.');
  if (whole && !(isText(r.site?.path) && isText(r.image?.path))) throw new Error('The request brings no finished gallery or no picture.');
  return r;
}

/** Everything that goes out is public for good, so it is looked through once more, whoever did that before. */
async function checkFiles(folder) {
  const names = (await readdir(folder, { recursive: true })).sort();
  if (!names.includes('index.html')) throw new Error('The finished gallery has no index.html.');
  for (const name of names) {
    const file = path.join(folder, name), about = await lstat(file);
    if (about.isDirectory()) continue;
    if (!about.isFile() || path.basename(name).startsWith('.')) throw new Error(`${name} does not belong in a gallery.`);
    if (about.size > LARGEST) throw new Error(`${name} is too large for the repository (${Math.round(about.size / 1e6)} MB).`);
    const leaks = leaksIn(await readFile(file, 'latin1'));
    if (leaks.length) throw new Error(`${name} holds ${leaks.join(' and ')}.`);
  }
}

const escaped = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** What a shared link shows. A gallery is a finished page, so the templates of this site can't add it. `about` is the Site. */
export function withShareTags(page, { id, title, description }, picture, about) {
  // The index page puts the picture at this address. What follows the question mark is new when the picture is:
  // places that show links keep a picture for as long as its address stays the same.
  const image = `${about.pictureUrl(id)}?v=${createHash('sha256').update(picture).digest('hex').slice(0, 8)}`;
  const tags = [
    ['property', 'og:title', title], ['property', 'og:type', 'website'], ['property', 'og:url', about.url(id)],
    ['property', 'og:description', description], ['property', 'og:site_name', about.title],
    ['property', 'og:image', image], ['property', 'og:image:alt', title],
    // The size of every card of Gallery Builder.
    ['property', 'og:image:width', '1600'], ['property', 'og:image:height', '900'],
    ['name', 'twitter:card', 'summary_large_image'],
  ].map(([kind, name, content]) => `    <meta ${kind}="${name}" content="${escaped(content)}">\n`).join('');
  const end = /[ \t]*<\/head>/i.exec(page);
  if (!end) throw new Error('The index.html of the gallery has no </head>.');
  return page.slice(0, end.index) + tags + page.slice(end.index);
}

/** Writes an entry into a checkout of this site. `today` counts as the day of publishing if it is a new one. */
export async function writeEntry(root, { gallery: { id, title, description }, version, site, image }, today, about) {
  await checkFiles(site.path);
  const leaks = leaksIn(`${title}\n${description}`);
  if (leaks.length) throw new Error(`The words hold ${leaks.join(' and ')}.`);
  const at = Object.fromEntries(Object.entries(placesOf(id)).map(([k, v]) => [k, path.join(root, v)]));
  const before = await readFile(at.data, 'utf8').then(JSON.parse, () => null);
  // Nothing of the last version stays behind.
  await rm(at.site, { recursive: true, force: true });
  await cp(site.path, at.site, { recursive: true, mode: constants.COPYFILE_FICLONE });
  const index = path.join(at.site, 'index.html');
  await writeFile(index, withShareTags(await readFile(index, 'utf8'), { id, title, description }, await readFile(image.path), about));
  await mkdir(path.dirname(at.image), { recursive: true });
  await cp(image.path, at.image);
  await mkdir(path.dirname(at.data), { recursive: true });
  await writeFile(at.data, `${JSON.stringify({ title, description, published: before?.published ?? today, version }, null, 2)}\n`);
}
