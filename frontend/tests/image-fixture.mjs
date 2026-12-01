import { createServer } from 'node:https';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

export async function startImageFixture() {
  const directory = await mkdtemp(join(tmpdir(), 'maruti-image-fixture-'));
  const keyFile = join(directory, 'key.pem');
  const certFile = join(directory, 'cert.pem');
  const configFile = join(directory, 'openssl.cnf');
  let tls;
  try {
    await writeFile(configFile, '[req]\ndistinguished_name = dn\n[dn]\n');
    await promisify(execFile)('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-config', configFile, '-subj', '/CN=localhost', '-keyout', keyFile, '-out', certFile]);
    tls = { key: await readFile(keyFile), cert: await readFile(certFile) };
  } finally { await rm(directory, { recursive: true, force: true }); }
  const sharp = createRequire(new URL('../../backend/package.json', import.meta.url))('sharp');
  const webp = await sharp({ create: { width: 120, height: 72, channels: 3, background: '#4681ab' } }).webp().toBuffer();
  const full = await sharp({ create: { width: 1200, height: 720, channels: 3, background: '#4681ab' } }).webp().toBuffer();
  let calls = [];
  let delay = 0;
  let active = 0;
  let peak = 0;
  const server = createServer(tls, (req, res) => {
    const url = new URL(req.url ?? '/', 'https://localhost');
    if (url.pathname === '/metrics') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ calls, active, peak, thumbnailBytes: webp.length, fullBytes: full.length }));
      return;
    }
    if (url.pathname === '/reset') { calls = []; peak = 0; delay = Number(url.searchParams.get('delay')); res.end('reset'); return; }
    calls.push(url.pathname + url.search);
    active++;
    peak = Math.max(active, peak);
    res.on('close', () => active--);
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('cache-control', 'public, max-age=3600');
    setTimeout(() => {
      if (res.destroyed) return;
      if (url.pathname.includes('000000000404.webp')) { res.writeHead(404); res.end(); return; }
      if (url.pathname.includes('000000000429.webp')) { res.writeHead(429); res.end(); return; }
      if (url.pathname.includes('000000000500.webp')) { res.setHeader('content-type', 'text/html'); res.end('<html>error</html>'); return; }
      if (url.pathname.includes('000000000501.webp')) { res.setHeader('content-type', 'image/webp'); res.end('bad bytes'); return; }
      res.setHeader('content-type', 'image/webp');
      res.end(url.search.includes('w-1200,') ? full : webp);
    }, delay);
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(5302, '127.0.0.1', resolve));
  return () => new Promise((resolve) => server.close(resolve));
}
