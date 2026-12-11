// HTTP loopback + traversal + CSRF guards for the Vaelor node server.
// Spins server.js on an ephemeral port with isolated state (never :8140).
const assert = require('assert');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

let PORT = 0;
const STATE = path.join(os.tmpdir(), 'vaelor_guard_state_' + Date.now() + '.json');
const ROOT = path.join(__dirname, '..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function req(method, target, { host, origin, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? (Buffer.isBuffer(body) ? body : Buffer.from(body)) : null;
    const headers = { Host: host || '127.0.0.1:' + PORT };
    if (origin !== undefined) headers.Origin = origin;
    if (data) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(data.length);
    }
    const r = http.request({ host: '127.0.0.1', port: PORT, path: target, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    r.on('error', (e) => resolve({ status: 'TRANSPORT-REFUSED', headers: {}, body: String(e && e.message) }));
    r.setTimeout(8000, () => r.destroy(new Error('timeout')));
    if (data) r.write(data);
    r.end();
  });
}

(async () => {
  PORT = await getFreePort();
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), VAELOR_STATE_FILE: STATE }
  });
  for (let i = 0; i < 60; i++) {
    const probe = await req('GET', '/api/health');
    if (probe.status === 200) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  // 1. Health OK + neutral banner + trusted CORS echo + Vary + hardening headers
  let r = await req('GET', '/api/health');
  assert.strictEqual(r.status, 200, 'health 200, got ' + r.status + ' ' + r.body.slice(0, 120));
  assert.ok(!r.headers.server, 'no Server banner leak, got ' + r.headers.server);
  assert.strictEqual(r.headers['access-control-allow-origin'], 'http://127.0.0.1');
  assert.strictEqual(r.headers.vary, 'Origin');
  assert.ok(String(r.headers['x-content-type-options']).includes('nosniff'));
  assert.ok(String(r.headers['content-security-policy'] || '').includes('frame-ancestors'));

  // 2. Static UI restored (was a 400 on every page load) + traversal blocked
  r = await req('GET', '/');
  assert.strictEqual(r.status, 200, 'studio index 200, got ' + r.status);
  assert.ok(r.body.includes('Vaelor'), 'index is the studio page');
  r = await req('GET', '/sub/../../etc/passwd');
  assert.ok([200, 404].includes(r.status), 'traversal status ' + r.status);
  assert.ok(!r.body.includes('root:'), 'no /etc/passwd leak');
  r = await req('GET', '/%2e%2e/%2e%2e/etc/passwd');
  assert.ok(!r.body.includes('root:'), 'no encoded traversal leak');

  // 3. DNS-rebinding guard
  r = await req('GET', '/api/health', { host: 'evil.example' });
  assert.strictEqual(r.status, 403, 'evil host 403, got ' + r.status);

  // 4. CSRF guard: evil-origin POST blocked, local-origin POST works
  r = await req('POST', '/api/tx/send', { origin: 'https://evil.example', body: JSON.stringify({ from: '@zoth', to: '@neal', amountVlr: 1 }) });
  assert.strictEqual(r.status, 403, 'evil origin 403, got ' + r.status);
  r = await req('POST', '/api/tx/send', { origin: 'http://127.0.0.1:3000', body: JSON.stringify({ from: '@zoth', to: '@neal', amountVlr: 1 }) });
  assert.strictEqual(r.status, 200, 'local origin send 200, got ' + r.status + ' ' + r.body.slice(0, 160));
  assert.ok(JSON.parse(r.body).ok, 'send receipt ok');

  // 5. Oversized body refused (413 or transport refusal — never processed)
  r = await req('POST', '/api/tx/send', { body: '{"from":"' + 'x'.repeat(1100000) + '"}' });
  assert.ok(r.status === 413 || r.status === 'TRANSPORT-REFUSED', 'oversize refused, got ' + r.status);

  // 6. Malformed / non-object bodies are 400, never 500
  r = await req('POST', '/api/tx/send', { body: '{nope' });
  assert.strictEqual(r.status, 400, 'malformed 400, got ' + r.status);
  r = await req('POST', '/api/tx/send', { body: '[1,2]' });
  assert.strictEqual(r.status, 400, 'non-object 400, got ' + r.status);

  // 7. Download filenames are header-safe (handle metachars neutralized)
  r = await req('GET', '/api/receipts/export?format=csv&handle=%22%3E%3Cscript');
  assert.strictEqual(r.status, 200);
  assert.ok(String(r.headers['content-disposition']).includes('vaelor_receipts__script_'), 'sanitized filename, got ' + r.headers['content-disposition']);

  child.kill('SIGTERM');
  console.log('GUARD TESTS PASSED (7/7)');
  process.exit(0);
})().catch((err) => {
  console.error('GUARD TESTS FAILED:', err);
  process.exit(1);
});
