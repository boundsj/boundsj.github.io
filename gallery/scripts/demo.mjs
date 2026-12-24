import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';

const host = '127.0.0.1';
const port = 1313;
const site = `http://${host}:${port}/`;

// Hugo can pick a different port when the default is busy. Never replace another server.
try {
  const probe = createServer().listen(port, host);
  await once(probe, 'listening');
  probe.close();
  await once(probe, 'close');

  console.log(`Gallery demo at ${site} (Ctrl-C to stop)`);
  const hugo = spawn('hugo', ['server', '-D', '--bind', host, '--port', String(port),
    '--baseURL', site, '--destination', '.preview'], {
    cwd: new URL('../../', import.meta.url), stdio: 'inherit',
  });
  process.once('SIGINT', () => hugo.kill('SIGINT'));
  process.once('SIGTERM', () => hugo.kill('SIGTERM'));
  const [code] = await once(hugo, 'exit');
  process.exitCode = code ?? 0;
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
