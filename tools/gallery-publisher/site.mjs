// Everything this publisher does with Git, GitHub and Hugo. All three sign in with what is on this computer already; no
// token is read, kept or printed here.
import { spawn } from 'node:child_process';
import { constants, readFileSync } from 'node:fs';
import { cp, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { placesOf } from './entry.mjs';

/** GitHub Pages publishes sites of up to 1 GB. */
const FULL = 1e9, NEARLY = 0.85e9;
const BASE = 'main';

// An app that was started from the Dock does not know where a shell finds its programs.
const PATH = [process.env.PATH, path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin'].join(path.delimiter);

const running = new Set();
/** Ends what was started here. Called when this program is told to stop. */
export const stopAll = () => { for (const child of running) child.kill('SIGTERM'); };

/** Runs a program to its end and resolves with what it printed. */
export function run(command, args, { cwd, accept = [0] } = {}) {
  return new Promise((resolve, reject) => {
    // Nobody is there to answer a question, so none may be asked.
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PATH, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } });
    let out = '', err = '';
    running.add(child);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { running.delete(child); reject(new Error(e.code === 'ENOENT' ? `${command} is not installed.` : e.message)); });
    child.on('close', (code) => {
      running.delete(child);
      if (accept.includes(code)) return resolve({ out: out.trim(), code });
      reject(new Error(`${command} ${args.find((a) => !a.startsWith('-')) ?? ''} did not work: ${(err.trim() || out.trim()).split('\n').slice(-5).join('\n') || `exit code ${code}`}`));
    });
  });
}

/** This repository, wherever it is checked out. */
export class Site {
  constructor(root, { github = 'gh' } = {}) {
    this.root = root;
    this.gh = github;
    const config = readFileSync(path.join(root, 'config.toml'), 'utf8'), of = (key) => new RegExp(`^${key}\\s*=\\s*['"]([^'"]+)`, 'm').exec(config)[1];
    this.address = of('baseURL').replace(/\/$/, '');
    this.title = of('title');
  }

  git(...args) { return run('git', args, { cwd: this.root }).then((r) => r.out); }
  url(id) { return `${this.address}/gallery/${id}/`; }
  /** Where the index page (themes/bounds-ascii/layouts/gallery/list.html) publishes the picture as it came. */
  pictureUrl(id) { return `${this.address}/gallery/${id}.jpg`; }

  fetch(branch) { return this.git('fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`); }

  /** What a branch of GitHub's copy says about a gallery, or null. */
  async entry(id, branch = BASE) {
    const { out, code } = await run('git', ['show', `origin/${branch}:${placesOf(id).data}`], { cwd: this.root, accept: [0, 128] });
    return code ? null : JSON.parse(out);
  }

  /** The pull request about a gallery that is still open. Only from this repository: anybody can name a branch in a fork. */
  async open(id) {
    const { out } = await run(this.gh, ['pr', 'list', '--state', 'open', '--base', BASE, '--limit', '200', '--json', 'number,url,headRefName,isCrossRepository'], { cwd: this.root });
    const own = new RegExp(`^gallery/${id}-[0-9a-f]{8}$`);
    return JSON.parse(out).find((p) => !p.isCrossRepository && own.test(p.headRefName)) ?? null;
  }

  /** A checkout of its own in a temporary folder, so that whatever is open or unsaved in this one is left alone. */
  async checkout(from) {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'gallery-publisher-')), root = path.join(folder, 'site');
    const close = async () => {
      await rm(folder, { recursive: true, force: true });
      await this.git('worktree', 'prune');
    };
    try {
      await this.git('worktree', 'add', '--quiet', '--detach', root, `origin/${from}`);
      // Pictures that Hugo has made smaller before. Without them a build takes a minute longer.
      const made = path.join(this.root, 'resources/_gen');
      if (await stat(made).catch(() => null)) await cp(made, path.join(root, 'resources/_gen'), { recursive: true, mode: constants.COPYFILE_FICLONE });
    } catch (e) {
      await close();
      throw e;
    }
    return { root, folder, close, git: (...args) => run('git', args, { cwd: root }).then((r) => r.out) };
  }
}

/** The version of Hugo that deploys the site. The workflow is the one place that says so. */
export async function hugoVersion(root) {
  const version = /^\s*HUGO_VERSION:\s*([\d.]+)\s*$/m.exec(await readFile(path.join(root, '.github/workflows/hugo.yml'), 'utf8'))?.[1];
  if (!version) throw new Error('The workflow does not say which Hugo it uses.');
  return version;
}

const bytesIn = async (folder) => {
  const sizes = await Promise.all((await readdir(folder, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => stat(path.join(e.parentPath, e.name))));
  return sizes.reduce((n, s) => n + s.size, 0);
};

/** Builds the whole site as the deploy does, and looks whether the gallery is where it should be. */
export async function buildSite({ root, folder }, id) {
  await run(path.join(root, 'scripts/check-private-hosts.sh'), [], { cwd: root });
  const out = path.join(folder, 'public');
  await run('mise', ['exec', `hugo-extended@${await hugoVersion(root)}`, '--', 'hugo', '--minify', '--quiet', '--destination', out], { cwd: root });
  const page = path.join('gallery', id, 'index.html');
  const [index, built, given] = await Promise.all([path.join(out, 'gallery/index.html'), path.join(out, page), path.join(root, 'static', page)].map((f) => readFile(f, 'utf8').catch(() => '')));
  if (!given || built !== given) throw new Error(`The built site does not have /gallery/${id}/.`);
  if (!new RegExp(`href=["']?[^"' >]*/gallery/${id}/`).test(index)) throw new Error(`The index page does not lead to /gallery/${id}/.`);
  const [shared, picture] = await Promise.all([path.join(out, `gallery/${id}.jpg`), path.join(root, placesOf(id).image)].map((f) => readFile(f).catch(() => null)));
  if (!picture || !shared?.equals(picture)) throw new Error(`The built site does not have the picture /gallery/${id}.jpg.`);
  const bytes = await bytesIn(out);
  if (bytes > FULL) throw new Error(`With this gallery the site would be ${(bytes / 1e9).toFixed(2)} GB, and GitHub Pages takes 1 GB.`);
  return { bytes, isNearlyFull: bytes > NEARLY };
}
