import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import manifest from '../runtime.json' with { type: 'json' };

const root = fileURLToPath(new URL('../', import.meta.url));
const files = Object.keys(manifest);

function checkTree(dir, built) {
  // Finder can add metadata anywhere in runtime/. Vite copies even hidden files.
  if (!lstatSync(dir).isDirectory()) throw new Error(`Expected a local directory: ${dir}`);
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const file = join(entry.parentPath, entry.name);
    if (entry.isFile() && entry.name === '.DS_Store') {
      rmSync(file, { force: true });
      continue;
    }
    if (built || entry.isDirectory()) continue;
    const path = file.slice(dir.length + 1);
    if (!entry.isFile() || !Object.hasOwn(manifest, path)) {
      throw new Error(`Unexpected file in Gallery runtime directory: ${path}`);
    }
  }
}

function verify(dir, built = false) {
  checkTree(dir, built);
  for (const path of files) {
    const digest = createHash('sha256').update(readFileSync(join(dir, path))).digest('hex');
    if (digest !== manifest[path]) throw new Error(`Unexpected SHA-256 for ${dir}/${path}. Check the runtime snapshot.`);
  }
  console.log(`Verified ${files.length} runtime files in ${dir}`);
}

const dest = join(root, 'runtime');
if (process.argv.includes('--verify-dist')) {
  verify(join(root, 'dist'), true);
} else if (!process.argv.includes('--sync')) {
  verify(dest);
} else {
  const source = process.env.MST_SOURCE || join(homedir(), 'Developer/MacStudioTour');
  const temp = mkdtempSync(join(root, '.stage-'));
  try {
    for (const path of files) {
      mkdirSync(dirname(join(temp, path)), { recursive: true });
      copyFileSync(join(source, 'public', path), join(temp, path));
    }
    verify(temp);
    // Verify the whole source before replacing any local file.
    if (existsSync(dest)) checkTree(dest, false);
    for (const path of files) {
      mkdirSync(dirname(join(dest, path)), { recursive: true });
      renameSync(join(temp, path), join(dest, path));
    }
    verify(dest);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
